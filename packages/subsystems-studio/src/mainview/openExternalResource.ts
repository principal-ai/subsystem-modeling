/**
 * The opener a subsystem graph calls when a reader follows an external's
 * resource link (a GitHub App's page, say).
 *
 * The React graph never navigates itself. Here the host is Studio, so the
 * page opens in the system browser rather than inside the webview. The URL is
 * built by the graph from the resource's name, never taken from the model as
 * written, and the graph only ever hands over an http(s) address.
 */

import type { SubsystemOpenExternalRequest } from "@principal-ai/subsystems-react";
import { electrobun } from "./rpc";

export function openExternalResource(request: SubsystemOpenExternalRequest): void {
	void electrobun.rpc!.request.openExternal({ url: request.url });
}
