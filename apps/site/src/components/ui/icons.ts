// The icons the site uses, resolved through the Hugeicons catalogue (free Stroke Rounded). Same meaning, same icon.
import {
  Alert02Icon,
  ArrowDown01Icon,
  ArrowLeft02Icon,
  ArrowRight02Icon,
  ArrowUpRight01Icon,
  BookOpen01Icon,
  CancelCircleIcon,
  Copy01Icon,
  DashboardSpeed01Icon,
  GithubIcon,
  HistoryIcon,
  PackageIcon,
  Robot01Icon,
  TerminalIcon,
  TestTubeIcon,
  Tick02Icon,
  TranslateIcon,
  WeightScaleIcon,
} from "@hugeicons/core-free-icons";

export const icons = {
  alert: Alert02Icon,
  expand: ArrowDown01Icon,
  back: ArrowLeft02Icon,
  forward: ArrowRight02Icon,
  external: ArrowUpRight01Icon,
  readme: BookOpen01Icon,
  avoid: CancelCircleIcon,
  copy: Copy01Icon,
  speed: DashboardSpeed01Icon,
  github: GithubIcon,
  history: HistoryIcon,
  npm: PackageIcon,
  agent: Robot01Icon,
  terminal: TerminalIcon,
  conformance: TestTubeIcon,
  done: Tick02Icon,
  language: TranslateIcon,
  size: WeightScaleIcon,
} as const;

export type IconName = keyof typeof icons;
