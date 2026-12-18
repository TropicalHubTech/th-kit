// Permissions declared once and used on a route and in a list. Roles and who holds them are data, edited by people.
import { type AccessStore, createAccess, defineAccess } from "@tropicalhub/kit-access";

export const shopPolicy = defineAccess({
  scopes: ["store"],
  permissions: {
    "orders.read": { scopes: ["store"] },
    "margins.read": { scopes: ["store"] },
    "roles.manage": {},
    "members.manage": { scopes: ["store"] },
  },
});

export const createShopAccess = (store: AccessStore) =>
  createAccess(shopPolicy, {
    store,
    manageRoles: "roles.manage",
    manageMembers: "members.manage",
  });

export interface Order {
  id: string;
  storeId: string;
  totalCents: number;
  marginCents: number;
}

/** Only the orders the person may see, and the margin only where they may see it: what is not allowed never leaves the server. */
export async function listOrders(
  access: ReturnType<typeof createShopAccess>,
  personId: string,
  orders: readonly Order[],
) {
  const person = await access.of(personId);
  const reach = person.reach("orders.read", "store");
  return orders
    .filter((order) => reach.everywhere || reach.ids.includes(order.storeId))
    .map(({ marginCents, ...order }) =>
      person.can("margins.read", { store: order.storeId }) ? { ...order, marginCents } : order,
    );
}
