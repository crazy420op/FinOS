import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { providerConfigFromEnv } from "@/lib/server/copilot/provider";

/** Configuration status only: never probe a provider or disclose its credentials. */
export async function GET(request: Request) {
  try {
    await requireApiOrSession(request, "settings.view", { mutation: false });
    return setCors(apiOk({
      irn: { liveAvailable: false, status: "PROVIDER_REQUIRED" },
      eway: { liveAvailable: false, status: "PROVIDER_REQUIRED" },
      assistant: {
        mode: providerConfigFromEnv() ? "EXTERNAL_CONFIGURED" : "LOCAL",
        connectionVerified: false,
      },
      simulationAvailable: process.env.NODE_ENV !== "production",
    }));
  } catch (error) {
    return setCors(handleApiError(error));
  }
}
