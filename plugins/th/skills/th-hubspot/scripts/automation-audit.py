#!/usr/bin/env python3
"""Trava só de leitura: lista as automações ativas da HubSpot que alcançam o que vai ser gravado.

Saída 0: nada notifica, fora o que já foi lido e anotado em --reviewed.
Saída 3: alguma automação pode notificar ou precisa ser lida.
Outra saída: a verificação não rodou, e isso vale como bloqueio.
"""
import argparse, concurrent.futures as cf, json, os, re, subprocess, sys, time, datetime as dt

CLI = os.path.expanduser('~/.hubspot/bin/hubspot')
CREATE_EVENT = '4-1463224'

NOTIFIES = {  # actionTypeId -> (level, what it does)
    '0-4': ('EXTERNAL', 'envia e-mail ao contato'),
    '0-23': ('EXTERNAL', 'envia e-mail a destinatários fixos'),
    '0-8': ('INTERNAL', 'avisa usuários por e-mail'),
    '0-9': ('INTERNAL', 'avisa usuários dentro da HubSpot'),
    '0-3': ('INTERNAL', 'cria tarefa (o responsável é avisado)'),
    '0-11': ('INTERNAL', 'troca o proprietário (ele é avisado)'),
}
INDIRECT = {'0-14': 'cria registro (verifique o que dispara nele)', '0-15': 'inscreve em outra automação',
            '0-63809083': 'põe em lista (pode disparar outra automação)',
            '0-31': 'muda o status de contato de marketing (cobrança)', '0-43347357': 'muda a inscrição de e-mail'}
SILENT = {'0-1', '0-5', '0-29', '0-33', '0-35', '0-63189541', '0-63863438', '0-73444249', '0-44475148'}
SEND_HINT = re.compile(r'single-send|transactional|/emails\b|/conversations/|sendmail|nodemailer|smtp|twilio|whatsapp|hooks\.slack', re.I)
HUBSPOT_HOSTS = ('hubapi.com', 'hubspot.com')


def cli(portal, *args):
    env = dict(os.environ, HUBSPOT_PORTAL_ID=portal)
    for _ in range(3):
        out = subprocess.run([CLI, *args], capture_output=True, text=True, env=env, timeout=90).stdout
        if out.strip():
            return out
    raise RuntimeError('CLI returned nothing for: ' + ' '.join(args))


def list_flows(portal):
    flows, after = [], None
    while True:
        args = ['workflows', 'list', '--limit', '100', '--format', 'json'] + (['--after', after] if after else [])
        page = json.loads(cli(portal, *args))
        flows += page['data']
        after = (page.get('meta') or {}).get('next')
        if not after:
            return flows


def get_flow(portal, flow_id):
    data = json.loads(cli(portal, 'workflows', 'get', flow_id))
    return data.get('data', data)


def match(filt, record):
    """True / False / None (unknown) for one property filter against the record profile."""
    prop, op = filt.get('property'), filt.get('operation') or {}
    if prop not in record:
        return None
    values, operator = record[prop], op.get('operator')
    wanted = [str(v) for v in (op.get('values') or ([op['value']] if op.get('value') is not None else []))]
    if operator in ('IS_ANY_OF', 'IS_EQUAL_TO', 'IS_NONE_OF', 'IS_NOT_EQUAL_TO'):
        inside = True if values <= set(wanted) else (False if not values & set(wanted) else None)
        if operator in ('IS_ANY_OF', 'IS_EQUAL_TO') or inside is None:
            return inside
        return not inside
    if operator == 'IS_KNOWN':
        return False if values == {''} else (True if '' not in values else None)
    if operator == 'IS_UNKNOWN':
        return True if values == {''} else (False if '' not in values else None)
    return None


def branch(node, record):
    """Three-valued evaluation of a HubSpot filter branch; only a proven False excludes."""
    # An association branch filters another object, whose properties are not the record profile.
    if not node or node.get('filterBranchType') == 'ASSOCIATION':
        return None
    parts = [match(f, record) for f in node.get('filters', []) if f.get('filterType') == 'PROPERTY']
    parts += [None for f in node.get('filters', []) if f.get('filterType') != 'PROPERTY']
    parts += [branch(b, record) for b in node.get('filterBranches', [])]
    if not parts:
        return None
    if node.get('filterBranchType', node.get('filterBranchOperator')) == 'OR':
        return True if True in parts else (None if None in parts else False)
    return False if False in parts else (None if None in parts else True)


def event_branch(node, record, creating):
    if node.get('eventTypeId') == CREATE_EVENT:
        return None if creating else False
    named = {f.get('property'): f for f in node.get('filters', [])}
    target = str((named.get('hs_name', {}).get('operation') or {}).get('value', ''))
    if target in record and 'hs_value' in named:
        return match(dict(named['hs_value'], property=target), record)
    return None


def can_enroll(flow, record, creating):
    crit = flow.get('enrollmentCriteria') or {}
    if crit.get('type') == 'MANUAL' or not crit:
        return False
    if crit.get('type') == 'EVENT_BASED':
        events = [event_branch(e, record, creating) for e in crit.get('eventFilterBranches', [])]
        if events and all(e is False for e in events):
            return False
        return branch(crit.get('refinementCriteria'), record) is not False
    return branch(crit.get('listFilterBranch'), record) is not False


def walk(node):
    if isinstance(node, dict):
        yield node
        for v in node.values():
            yield from walk(v)
    elif isinstance(node, list):
        for v in node:
            yield from walk(v)


def next_ids(node):
    if isinstance(node, dict):
        if node.get('nextActionId'):
            yield str(node['nextActionId'])
        for v in node.values():
            yield from next_ids(v)
    elif isinstance(node, list):
        for v in node:
            yield from next_ids(v)


def reachable(flow, record):
    """Actions a record can get to: a list branch is cut only when its filter is proven False."""
    actions = {str(a.get('actionId')): a for a in flow.get('actions', [])}
    pending, seen = [str(flow.get('startActionId'))], set()
    if pending[0] not in actions:
        return list(actions.values())
    while pending:
        current = pending.pop()
        if current in seen or current not in actions:
            continue
        seen.add(current)
        a = actions[current]
        if a.get('type') == 'LIST_BRANCH':
            open_branches = [b for b in a.get('listBranches', []) if branch(b.get('filterBranch'), record) is not False]
            pending += next_ids([open_branches, a.get('defaultBranch'), a.get('connection')])
        else:
            pending += next_ids(a)
    return [actions[i] for i in seen]


def findings(flow, record):
    out = []
    for a in reachable(flow, record):
        kind, code, type_id = a.get('type'), a.get('sourceCode') or '', str(a.get('actionTypeId') or '')
        if kind in ('STATIC_BRANCH', 'LIST_BRANCH', 'AB_TEST_BRANCH', 'CRITERIA_BRANCH'):
            continue
        if kind == 'WEBHOOK':
            url = a.get('webUrl') or ''
            out.append(('EXTERNAL', 'webhook para ' + (url.split('/')[2] if '//' in url else url or 'endereço desconhecido')))
        elif kind == 'CUSTOM_CODE' or code:
            hosts = sorted({h for h in re.findall(r'https?://([\w.-]+)', code) if not h.endswith(HUBSPOT_HOSTS)})
            hints = sorted({m.lower() for m in SEND_HINT.findall(code)})
            if hosts or hints:
                out.append(('READ', 'código próprio: ' + ', '.join(hosts + hints)))
        elif type_id in NOTIFIES:
            out.append(NOTIFIES[type_id])
        elif type_id in INDIRECT:
            out.append(('INDIRECT', INDIRECT[type_id]))
        elif type_id.startswith('1-'):
            out.append(('READ', 'ação de app ' + type_id + ' (pode mandar mensagem para fora)'))
        elif type_id == '0-5':
            fields = a.get('fields') or {}
            prop, value = fields.get('property_name'), (fields.get('value') or {}).get('staticValue')
            if prop == 'hubspot_owner_id':
                out.append(('INTERNAL', 'define o proprietário (ele é avisado)'))
            elif prop in ('hs_pipeline', 'hs_pipeline_stage') and prop in record and str(value) not in record[prop]:
                out.append(('INDIRECT', f'move o registro ({prop}={value}; verifique esse destino)'))
        elif type_id not in SILENT:
            out.append(('READ', 'ação desconhecida ' + type_id))
    return sorted(set(out))


def with_enrolled(portal, flow, record, by_id, depth=0):
    """Findings of the flow plus those of any workflow it enrolls records into."""
    out = findings(flow, record)
    for a in reachable(flow, record):
        if str(a.get('actionTypeId')) != '0-15' or depth > 2:
            continue
        target = str((a.get('fields') or {}).get('flow_id') or '')
        if target in by_id:
            out += with_enrolled(portal, by_id[target], record, by_id, depth + 1)
        else:
            out.append(('READ', f'inscreve na automação {target}, que não foi lida'))
    return sorted(set(out))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--portal', required=True, help='id do portal')
    p.add_argument('--object', default='0-5', help='objectTypeId gravado (0-1 contato, 0-3 negócio, 0-5 ticket)')
    p.add_argument('--set', action='append', default=[], metavar='propriedade=valor',
                   help='valor que os registros gravados podem ter; repita para vários; vazio (propriedade=) para o que eles não têm')
    p.add_argument('--update', action='store_true', help='atualização de registro existente, não criação')
    p.add_argument('--cache', help='onde guardar as definições (padrão ~/.cache/th-hubspot-automations/<portal>)')
    p.add_argument('--reviewed', help='arquivo com "flowId:revisionId  por que não alcança estes registros" por linha; '
                                      'automação editada muda de revisão e volta a bloquear')
    args = p.parse_args()
    reviewed = set()
    if args.reviewed:
        with open(args.reviewed) as fh:
            reviewed = {line.split()[0] for line in fh if line.strip() and not line.startswith('#') and len(line.split()) > 1}
    record = {}
    for pair in args.set:
        name, value = pair.split('=', 1)
        record.setdefault(name, set()).add(value)
    cache = args.cache or os.path.expanduser('~/.cache/th-hubspot-automations/' + args.portal)
    os.makedirs(cache, exist_ok=True)
    listed = [f for f in list_flows(args.portal) if f.get('isEnabled')]
    def read(item):
        path = os.path.join(cache, item['id'] + '.json')
        if os.path.exists(path):
            with open(path) as fh:
                kept = json.load(fh)
            if kept.get('revisionId') == item.get('revisionId'):
                return kept
        flow = get_flow(args.portal, item['id'])
        if 'revisionId' not in flow:
            raise RuntimeError('automação não lida: ' + item['id'])
        with open(path, 'w') as fh:
            json.dump(flow, fh)
        return flow

    flows, started = [], time.time()
    with cf.ThreadPoolExecutor(12) as pool:
        for n, flow in enumerate(pool.map(read, listed), 1):
            flows.append(flow)
            if n % 50 == 0 or n == len(listed):
                print(f'lendo automações {n}/{len(listed)} ({time.time() - started:.0f}s)', file=sys.stderr, flush=True)
    by_id = {f['id']: f for f in flows}
    hits = []
    for f in flows:
        same = f.get('objectTypeId') == args.object
        associated = not same and any(n.get('objectTypeId') == args.object for n in walk(f.get('enrollmentCriteria')))
        if not (same and can_enroll(f, record, not args.update) or associated):
            continue
        found = with_enrolled(args.portal, f, record, by_id)
        if found:
            hits.append((f, found, 'por associação' if associated else 'direta'))
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).strftime('%d/%m/%Y %H:%M')
    print(f'portal {args.portal} | {now} (Brasília) | {len(flows)} automações ativas lidas | objeto {args.object} { {k: sorted(v) for k, v in record.items()} }')
    order = {'EXTERNAL': 0, 'READ': 1, 'INTERNAL': 2, 'INDIRECT': 3}
    for level in order:
        rows = [h for h in hits if min(h[1], key=lambda x: order[x[0]])[0] == level]
        if rows:
            label = {'EXTERNAL': 'SAI DA EMPRESA', 'READ': 'PRECISA LER', 'INTERNAL': 'AVISA USUÁRIOS', 'INDIRECT': 'INDIRETO'}[level]
            print(f'\n== {label}: {len(rows)}')
        for f, found, how in sorted(rows, key=lambda h: h[0]['name']):
            seen = 'revisada | ' if f"{f['id']}:{f.get('revisionId')}" in reviewed else ''
            print(f"{seen}{f['id']}:{f.get('revisionId')} | {f['name'].strip()} | {'; '.join(sorted({w for _, w in found}))} | {how}")
    loud = [h for h in hits if any(l in ('EXTERNAL', 'READ', 'INTERNAL') for l, _ in h[1])]
    blocking = [h for h in loud if f"{h[0]['id']}:{h[0].get('revisionId')}" not in reviewed]
    print(f'\nRESULTADO: {"BLOQUEADO" if blocking else "LIBERADO"} ({len(blocking)} podem notificar ou precisam ser lidas, '
          f'{len(loud) - len(blocking)} já revisadas, {len(hits) - len(loud)} só indiretas)')
    print('Fora do alcance desta checagem: aviso nativo da HubSpot (atribuição de proprietário) e webhooks de apps instalados.')
    sys.exit(3 if blocking else 0)


if __name__ == '__main__':
    main()
