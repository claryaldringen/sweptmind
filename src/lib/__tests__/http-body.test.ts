import { describe, it, expect } from "vitest";
import { attachmentDisposition, BodyTooLargeError, readBodyWithLimit } from "../http-body";

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

describe("readBodyWithLimit", () => {
  it("joins the chunks of a body within the limit", async () => {
    const body = await readBodyWithLimit(streamOf("hello ", "world"), 11);
    expect(new TextDecoder().decode(body)).toBe("hello world");
  });

  it("returns an empty body when there is none", async () => {
    expect(await readBodyWithLimit(null, 10)).toHaveLength(0);
  });

  it("stops reading as soon as the limit is exceeded", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(1024));
      },
    });

    await expect(readBodyWithLimit(endless, 4096)).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(pulled).toBeLessThan(10);
  });
});

describe("attachmentDisposition", () => {
  it("always says attachment and carries both forms of the name", () => {
    expect(attachmentDisposition("report.pdf")).toBe(
      "attachment; filename=\"report.pdf\"; filename*=UTF-8''report.pdf",
    );
  });

  it("encodes non-ASCII names per RFC 5987", () => {
    expect(attachmentDisposition("Žádost (1).pdf")).toBe(
      "attachment; filename=\"__dost (1).pdf\"; filename*=UTF-8''%C5%BD%C3%A1dost%20%281%29.pdf",
    );
  });

  it("cannot be broken out of with quotes or line breaks", () => {
    const header = attachmentDisposition('a".html\r\nSet-Cookie: x=1; "b.txt');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.match(/"/g)).toHaveLength(2);
    expect(header.startsWith('attachment; filename="a_.html__Set-Cookie: x=1; _b.txt";')).toBe(
      true,
    );
  });
});
