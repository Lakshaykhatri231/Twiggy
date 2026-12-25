import { expect, it } from "vitest";
import { nextPath } from "@/lib/next-path";

it("logging in only ever leads to a page of ours", () => {
  const at = (n: string | null) => nextPath(n, "https://twiggy.example");
  for (const bad of [null, "", "//evil.example", "/\\evil.example", "/\t/evil.example", "/\n//evil.example", "https://evil.example", "javascript:alert(1)", "\\\\evil.example", "/.//evil.example/x", "/..//evil.example", "/x/..//evil.example", "/%2e//evil.example"]) expect(at(bad), String(bad)).toBe("/genie");
  expect(at("/oauth/authorize?client_id=a&state=b%2Fc")).toBe("/oauth/authorize?client_id=a&state=b%2Fc");
  expect(at("/g/abc#menu")).toBe("/g/abc#menu");
});
