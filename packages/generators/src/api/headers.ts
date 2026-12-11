import { templates } from "../template";
import { apiRecipes } from "./templates";

export function renderHeadersFromRequest(
	requestType: "Request" | "FastifyRequest",
) {
	return templates
		.render(apiRecipes["headers-from-request.ts"], {
			REQUEST_TYPE: requestType,
		})
		.trimEnd();
}
