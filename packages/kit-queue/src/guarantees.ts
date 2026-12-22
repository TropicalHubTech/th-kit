/**
 * What this version of the queue does, by name, for a consumer that cannot work without it: an app publishing a new version
 * while the previous one still runs jobs checks for these before it lets two copies overlap.
 */
export const QUEUE_GUARANTEES: readonly string[] = [
  // A worker asked to stop renews its leases until the running jobs end.
  "lease-kept-while-draining",
  // The ticks of a recurring entry never run together, and at most one waits.
  "recurring-never-overlaps",
];
