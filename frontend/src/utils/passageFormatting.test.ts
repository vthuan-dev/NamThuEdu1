import { expect, it } from "vitest";
import { formatPassageHtml } from "./passageFormatting";

it("retains author formatting and student highlights across nested text nodes", () => {
  const raw = '<p>Read <b>the <u>bold</u></b> words.</p><p>Next &amp; last.</p>';
  const root = document.createElement("div");
  root.innerHTML = formatPassageHtml(raw, [
    { startOffset: 5, endOffset: 13, id: "note", color: "#ffff00" },
  ]);
  expect(root.querySelector("b u")?.textContent).toBe("bold");
  expect(root.textContent).toBe("Read the bold words.\n\nNext & last.");
  expect([...root.querySelectorAll("mark")].map(n => n.textContent).join("")).toBe("the bold");
});

it("preserves style-based emphasis, marker text, and escapes literal text safely", () => {
  const root = document.createElement("div");
  root.innerHTML = formatPassageHtml('<span style="font-weight:700;text-decoration:underline">Word</span> [A] &lt;img src=x onerror=alert(1)&gt;<script>alert(1)</script>', [], true);
  expect(root.querySelector("span")?.style.fontWeight).toBe("700");
  expect(root.querySelector("span")?.style.textDecoration).toBe("underline");
  expect(root.textContent).toContain("[A]");
  expect(root.querySelector("img,script")).toBeNull();
});
