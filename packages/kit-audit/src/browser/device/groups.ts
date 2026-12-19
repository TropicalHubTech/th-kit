/** Registry of the health groups: each one turns a browser API into samples for the minute aggregator. */
import { installCorrelation } from "./calls.ts";
import { installNavigation } from "./navigation.ts";
import { installProbe } from "./probe.ts";
import { installCpuPressure } from "./signals-pressure.ts";
import { installReports } from "./signals-reports.ts";
import {
  installDom,
  installEnergy,
  installErrors,
  installNetwork,
  installTabState,
} from "./signals-env.ts";
import {
  installFluidity,
  installLongTasks,
  installMemory,
  installResponsiveness,
  installVitals,
} from "./signals-perf.ts";
import type { DeviceGroup, GroupInstaller } from "./types.ts";

/** The installers by group (`profile` and `benchmark` are not here: they write their own lines). */
export const GROUP_INSTALLERS: Partial<Record<DeviceGroup, GroupInstaller>> = {
  memory: installMemory,
  longTasks: installLongTasks,
  responsiveness: installResponsiveness,
  fluidity: installFluidity,
  vitals: installVitals,
  navigation: installNavigation,
  network: installNetwork,
  energy: installEnergy,
  tabState: installTabState,
  dom: installDom,
  errors: installErrors,
  correlation: installCorrelation,
  probe: installProbe,
  cpuPressure: installCpuPressure,
  reports: installReports,
};
