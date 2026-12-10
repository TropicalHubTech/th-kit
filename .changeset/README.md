# Changesets

Toda mudança que afeta quem consome o kit leva uma entrada de versão: `bunx changeset`, escolha os pacotes e o nível (patch, minor, major) e descreva o que mudou. No merge, `bun run version-packages` atualiza as versões e os `CHANGELOG.md`, e a publicação sai para o npm com `bun run release`, rodado de uma máquina já logada no npm (`npm login`, membro da organização `@tropicalhub`), sem CI e sem provenance.
