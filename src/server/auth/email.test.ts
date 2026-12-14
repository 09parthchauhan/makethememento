import { afterEach, describe, expect, test, vi } from "vitest";

import {
  createSignInEmailSender,
  EMAIL_LINK_MAX_AGE_SECONDS,
  SignInEmailError,
  type SignInEmailMessage,
} from "./email";

const FROM = "Store <no-reply@email.invalid>";
const ADDRESS = "someone@example.test";
const LINK =
  'https://store.invalid/api/auth/callback/email?token=abc&email=someone%40example.test&x="<b>';

afterEach(() => {
  vi.unstubAllEnvs();
});

function fakeEmails(result: { error: unknown } | Error = { error: null }) {
  const sent: SignInEmailMessage[] = [];
  return {
    sent,
    emails: {
      send: vi.fn(async (message: SignInEmailMessage) => {
        sent.push(message);
        if (result instanceof Error) throw result;
        return result;
      }),
    },
  };
}

describe("sign-in email", () => {
  test("blocks provider email calls in development mock mode", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PHASE", "phase-development-server");
    vi.stubEnv("MOCK_MODE", "true");
    const { emails } = fakeEmails();

    await expect(
      createSignInEmailSender({ emails, from: FROM })({
        identifier: ADDRESS,
        url: LINK,
      }),
    ).rejects.toThrow(
      "Backend services are unavailable while MOCK_MODE=true in development.",
    );
    expect(emails.send).not.toHaveBeenCalled();
  });

  test("email links expire after 15 minutes", () => {
    expect(EMAIL_LINK_MAX_AGE_SECONDS).toBe(15 * 60);
  });

  test("sends the link from EMAIL_FROM to the requested address", async () => {
    const { sent, emails } = fakeEmails();
    await createSignInEmailSender({ emails, from: FROM })({
      identifier: ADDRESS,
      url: LINK,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ from: FROM, to: ADDRESS });
    expect(sent[0]?.subject).toBeTruthy();
    expect(sent[0]?.text).toContain(LINK);
    expect(sent[0]?.text).toContain("15 minutes");
  });

  test("escapes the link in the HTML body", async () => {
    const { sent, emails } = fakeEmails();
    await createSignInEmailSender({ emails, from: FROM })({
      identifier: ADDRESS,
      url: LINK,
    });
    const html = sent[0]?.html ?? "";
    expect(html).not.toContain(LINK);
    expect(html).not.toContain("<b>");
    expect(html).toContain(
      "token=abc&amp;email=someone%40example.test&amp;x=&quot;&lt;b&gt;",
    );
  });

  test.each([
    ["CR", `someone@example.test\rBcc: other@example.test`],
    ["LF", `someone@example.test\nBcc: other@example.test`],
    ["CRLF", `someone@example.test\r\nBcc: other@example.test`],
    ["a trailing CR", "someone@example.test\r"],
    ["a trailing LF", "someone@example.test\n"],
    ["a leading CRLF", "\r\nsomeone@example.test"],
  ])(
    "refuses a recipient containing %s before calling the provider",
    async (_label, identifier) => {
      const { emails } = fakeEmails();
      const failure = await createSignInEmailSender({ emails, from: FROM })({
        identifier,
        url: LINK,
      }).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(SignInEmailError);
      expect(emails.send).not.toHaveBeenCalled();
      expect(String(failure)).not.toContain("someone");
      expect(String(failure)).not.toContain("other@example");
    },
  );

  test("still sends to an ordinary recipient", async () => {
    const { emails } = fakeEmails();
    await createSignInEmailSender({ emails, from: FROM })({
      identifier: ADDRESS,
      url: LINK,
    });
    expect(emails.send).toHaveBeenCalledTimes(1);
  });

  test.each([
    [
      "an error result",
      {
        error: {
          name: "validation_error",
          message: `bad recipient ${ADDRESS}`,
        },
      },
    ],
    ["a network failure", new Error(`connect failed for ${ADDRESS} ${LINK}`)],
  ])(
    "throws a safe typed error on %s without personal data",
    async (_label, result) => {
      const { emails } = fakeEmails(result);
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
      const failure = await createSignInEmailSender({ emails, from: FROM })({
        identifier: ADDRESS,
        url: LINK,
      }).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(SignInEmailError);
      const exposed = JSON.stringify({
        message: String(failure),
        cause: (failure as Error).cause ?? null,
      });
      expect(exposed).not.toContain(ADDRESS);
      expect(exposed).not.toContain("token=abc");
      expect(errorLog).not.toHaveBeenCalled();
    },
  );
});
