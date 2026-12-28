import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { askForCode, emailedCode } from "./auth";
import { orUnknownPage, UnknownPage } from "./authkit";

// The tests of a sign-out are skipped when AuthKit's pages changed, or when Magic
// Auth is off. Nothing else may skip them: a skip leaves the run green. Here with
// made-up pages and answers, so nothing goes to WorkOS.

const PAGE = "https://made-up.authkit.app/";
const expected = new Error("what the test expected");

async function thrownOn(page: Page, { url = PAGE, status = 200, body }: { url?: string; status?: number; body: string }): Promise<unknown> {
  await page.route(url, (route) => route.fulfill({ status, contentType: "text/html", body: `<!doctype html><title>Sign in</title>${body}` }));
  await page.goto(url);
  return await orUnknownPage(page, expected);
}

for (const [what, body] of [
  ["a button that no test knows", "<h1>Is it you?</h1><button>Hold to go on</button>"],
  ["a field that no test knows", '<label>Phone number <input type="tel"></label>'],
  ["a question after the sign-in", "<h1>Sign in faster next time</h1><button>Create a passkey</button><button>Skip</button>"],
]) {
  test(`AuthKit's pages changed when AuthKit shows ${what}`, async ({ page }) => {
    const thrown = await thrownOn(page, { body });
    expect(thrown).toBeInstanceOf(UnknownPage);
    expect((thrown as Error).cause).toBe(expected);
  });
}

const NEW = "<h1>Is it you?</h1><button>Hold to go on</button>";
for (const [what, shown] of [
  ["AuthKit still asks for the email address", { body: '<input type="email"><button>Continue</button>' }],
  ["AuthKit still asks for the password", { body: '<input type="password"><button>Sign in</button>' }],
  ["AuthKit offers a code, and the test wanted a password", { body: "<button>Email me a code</button>" }],
  ["AuthKit says that something went wrong", { body: "<h1>Something went wrong</h1><button>Reload</button>" }],
  ["AuthKit says that the request is invalid", { body: "<p>The redirect URI is invalid.</p><button>Go back</button>" }],
  ["AuthKit asks for a proof that no robot is there", { body: "<p>Verify you are human</p><button>Verify</button>" }],
  ["AuthKit's page stays empty", { body: "<div></div>" }],
  ["AuthKit's page has only words", { body: "<p>Loading</p>" }],
  ["AuthKit's server answers with a fault", { status: 503, body: NEW }],
  ["the page is not AuthKit's", { url: "https://made-up.example.org/", body: NEW }],
  ["the page is of a site that only looks like AuthKit's", { url: "https://made-up-authkit.app/", body: NEW }],
] as const) {
  test(`an error stays the error it is when ${what}`, async ({ page }) => {
    expect(await thrownOn(page, shown)).toBe(expected);
  });
}

test("an error stays the error it is when the page is gone", async ({ page }) => {
  await thrownOn(page, { body: NEW });
  await page.close();
  expect(await orUnknownPage(page, expected)).toBe(expected);
});

test.describe("what WorkOS answers", () => {
  const real = globalThis.fetch;
  test.afterEach(() => {
    globalThis.fetch = real;
  });

  const json = (status: number, body: object) => Response.json(body, { status });
  function answerWith(answer: (method: string, url: URL) => Response): void {
    globalThis.fetch = async (input, init) => answer(init?.method ?? "GET", new URL(String(input)));
  }

  // As WorkOS does it: the oldest first, and no page with both limits.
  function withCodes(events: { id: string; email: string }[]): void {
    answerWith((_, { pathname, searchParams }) => {
      if (pathname !== "/events") return json(200, { code: `code of ${pathname.split("/").at(-1)}` });
      const after = searchParams.get("after");
      if (after && searchParams.has("range_start")) return json(400, {});
      const from = after ? events.findIndex(({ id }) => id === after) + 1 : 0;
      const data = events.slice(from, from + Number(searchParams.get("limit"))).map((event) => ({ data: event }));
      return json(200, { data, list_metadata: { after: from + data.length < events.length ? data.at(-1)?.data.id : null } });
    });
  }
  const others = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `other-${from + i}`, email: "other@example.org" }));

  test("the newest code is found however many others there are, and each is given once", async () => {
    const email = "sam@example.org";
    withCodes([...others(0, 50), { id: "older", email }, ...others(50, 160), { id: "newer", email }, ...others(210, 5)]);
    expect(await emailedCode(email, "magic_auth")).toBe("code of newer");
    expect(await emailedCode(email, "magic_auth")).toBe("code of older");
  });

  test("a full last page is the last", async () => {
    const email = "kim@example.org";
    withCodes([...others(0, 199), { id: "last of a full page", email }]);
    expect(await emailedCode(email, "email_verification")).toBe("code of last%20of%20a%20full%20page");
  });

  const withRefusal = (status: number, body: object) =>
    answerWith((method, { pathname }) => {
      if (pathname === "/user_management/magic_auth") return json(status, body);
      return method === "GET" ? json(200, { data: [] }) : json(201, {});
    });

  test("Magic Auth is off only when WorkOS says so", async () => {
    withRefusal(201, {});
    expect(await askForCode()).toBeNull();
    withRefusal(400, { message: "Magic Auth is disabled" });
    expect(await askForCode()).toContain("Magic Auth is disabled");
  });

  for (const [status, message] of [
    [400, "The email is invalid"],
    [401, "The key is not allowed to use Magic Auth"],
    [403, "Magic Auth is not allowed for this key"],
    [500, "Magic Auth is not available"],
    [503, "Magic Auth is not available"],
  ] as const) {
    test(`${status} "${message}" is an error, and not Magic Auth that is off`, async () => {
      withRefusal(status, { message });
      await expect(askForCode()).rejects.toThrow(`WorkOS answered ${status} to a request for a code to sign in with`);
    });
  }
});
