# Simulating combinations

Nobody can judge a panel with whatever data happens to exist. In development, test, and staging, the screen itself lets you choose what the data looks like and shows the real panel under that condition. In production this does not exist. Basis and rules of the app's Simulator: `th-simulator`.

## What gets combined

Independent axes, one value from each, all one click away:

| Axis | Minimum values |
|---|---|
| Time with data | none, 1 month, 3, 6, 12; start in the middle of the period |
| Number of records | 0, 1, few, 100 or more |
| Situation | all fine, one near the limit, several over, extreme overrun |
| Result | comfortable, tight, negative, without the measure (cost not registered) |
| Period | past, in progress, future |
| Size | small values, millions, long names |
| Who is viewing | each role that changes what the page shows |
| Response | normal, slow, denied, arriving live |

The axes come from what the panel shows: add the ones for the subject, remove what does not exist in it. An impossible combination is disabled, with the reason.

- **Ready-made scenarios** with names for the cases that break the most: first month of use, healthy year, bad year, full house, no money in sight, nothing yet. Starting from one and changing an axis is the common use.
- Going back to the real data is always one click away.

## How it is built

- **Fake only the source:** the API response, in the contract's format, assembled by a pure function from the combination. Calculation, components, filters, chart, and states are the real ones; a fake panel beside the real one proves nothing.
- The function respects the business math: total is the sum of the rows, profit is revenue minus cost. Same combination, same data, always; no loose randomness, so captures repeat.
- The simulated role only takes away what the person sees, it never grants what they cannot see.
- **Nothing is saved** and nothing leaves the browser. It applies only to that tab. An action that would change real data is disabled while simulating, and an exported file says in its name that it is simulated.
- **It is always clear that it is a simulation:** a discreet, fixed strip says the numbers are made up, with the scenario and the way out.
- The combination goes in the address, to send the case's link to another person and for the capture script to open each one. A simulation address opened in production shows the real data.
- The server says which environment it is; the screen never decides by domain name. The production bundle does not ship the scenarios.

## Use

- The control opens from the panel's own page and also from the app's Simulator. It is a small panel that does not cover what is being evaluated: the numbers change with it open.
- Whoever designs starts here, and whoever reviews goes through the scenarios before approving. A defect found in real use becomes a scenario in the same task.
- A new axis in the panel (measure, role, state) gets its value in the simulation in the same task.
