// Keeps one CRM contact per account of your app. Upserting by a property with unique values is safe to run again, so a job can
// be retried even when HubSpot gave no verdict.
import { isHubspotError, type Hubspot } from "@tropicalhub/kit-hubspot";

export async function syncContact(
  hubspot: Hubspot,
  profile: { key: string; firstName: string },
): Promise<"created" | "updated" | "retry"> {
  try {
    const contact = await hubspot.upsert("contacts", {
      idProperty: "record_key",
      id: profile.key,
      properties: { firstname: profile.firstName },
    });
    return contact.created ? "created" : "updated";
  } catch (error) {
    if (isHubspotError(error) && (error.retryable || error.kind === "unknown_outcome"))
      return "retry";
    throw error;
  }
}
