import { NextRequest, NextResponse } from "next/server";
import { CalDavHandler } from "@/server/caldav/caldav-handler";
import { services, repos } from "@/infrastructure/container";
import { rateLimit } from "@/lib/rate-limit";

const handler = new CalDavHandler(services.calendar, repos.user);

type Params = { params: Promise<{ token: string; path: string[] }> };

/** One event is a few kB; a multiget REPORT lists hrefs. Anything bigger isn't a calendar client. */
const MAX_PUT_BYTES = 256 * 1024;
const MAX_REPORT_BYTES = 1024 * 1024;

/** The request body as text, or null when it is larger than `maxBytes`. */
async function readBody(request: NextRequest, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) return null;
  if (!request.body) return "";

  // Content-Length can be missing or wrong → count what actually arrives
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf-8");
}

function uidFromFilename(filename: string): string {
  const name = filename.replace(/\.ics$/, "");
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

async function handleRequest(request: NextRequest, context: Params) {
  const rateLimited = rateLimit(request, { maxRequests: 120 });
  if (rateLimited) return rateLimited;

  const { token, path } = await context.params;
  const user = await handler.authenticate(token);
  if (!user) return new NextResponse("Unauthorized", { status: 401 });

  const method = request.method;
  const lastSegment = path[path.length - 1];
  const pathStr = "/" + path.join("/") + (lastSegment?.includes(".") ? "" : "/");

  if (method === "PROPFIND") {
    const result = await handler.handlePropfind(token, pathStr, user);
    return new NextResponse(result.body, {
      status: result.status,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        DAV: "1, calendar-access",
      },
    });
  }

  if (method === "REPORT" || method === "POST") {
    // CalDAV clients may use POST for REPORT in some cases
    const body = await readBody(request, MAX_REPORT_BYTES);
    if (body === null) return new NextResponse("Payload Too Large", { status: 413 });
    if (body.includes("calendar-query") || body.includes("calendar-multiget")) {
      const result = await handler.handleReport(token, user, body);
      return new NextResponse(result.body, {
        status: result.status,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          DAV: "1, calendar-access",
        },
      });
    }
  }

  // GET individual .ics file
  if (method === "GET") {
    const filename = path[path.length - 1];
    if (!filename?.endsWith(".ics")) return new NextResponse("Not Found", { status: 404 });
    const icalUid = uidFromFilename(filename);
    const result = await handler.handleGet(token, user, icalUid);
    if (result.status !== 200) return new NextResponse(result.body, { status: result.status });
    return new NextResponse(result.body, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        ...(result.etag ? { ETag: result.etag } : {}),
      },
    });
  }

  // PUT .ics file
  if (method === "PUT") {
    const filename = path[path.length - 1];
    if (!filename?.endsWith(".ics")) return new NextResponse("Bad Request", { status: 400 });
    const icalUid = uidFromFilename(filename);
    const body = await readBody(request, MAX_PUT_BYTES);
    if (body === null) return new NextResponse("Payload Too Large", { status: 413 });
    const result = await handler.handlePut(token, user, icalUid, body, {
      ifMatch: request.headers.get("If-Match"),
      ifNoneMatch: request.headers.get("If-None-Match"),
    });
    return new NextResponse(result.body || null, {
      status: result.status,
      headers: result.etag ? { ETag: result.etag } : {},
    });
  }

  // DELETE .ics file
  if (method === "DELETE") {
    const filename = path[path.length - 1];
    if (!filename?.endsWith(".ics")) return new NextResponse("Not Found", { status: 404 });
    const icalUid = uidFromFilename(filename);
    const result = await handler.handleDelete(user, icalUid);
    return new NextResponse(null, { status: result.status });
  }

  if (method === "OPTIONS") {
    return new NextResponse(null, {
      status: 200,
      headers: {
        Allow: "OPTIONS, PROPFIND, REPORT, GET, PUT, DELETE",
        DAV: "1, calendar-access",
      },
    });
  }

  return new NextResponse("Method Not Allowed", { status: 405 });
}

export {
  handleRequest as GET,
  handleRequest as POST,
  handleRequest as PUT,
  handleRequest as DELETE,
  handleRequest as PATCH,
  handleRequest as OPTIONS,
};
