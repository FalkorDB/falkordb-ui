import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function getWindowHandlerBody(source: string, name: string) {
  const start = source.indexOf(`window.${name} = () => {`);
  expect(start, `Expected example to define window.${name}`).toBeGreaterThanOrEqual(0);

  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index++) {
    if (source[index] === "{") depth++;
    if (source[index] === "}" && --depth === 0) return source.slice(bodyStart + 1, index);
  }
  throw new Error(`Could not find end of window.${name}`);
}

describe("example caption controls", () => {
  it("exposes and applies the shared caption font size", () => {
    const html = readFileSync(resolve("examples/falkordb-canvas.example.html"), "utf8");
    const example = new DOMParser().parseFromString(html, "text/html");
    const captionFontSize = example.querySelector<HTMLInputElement>("#ns-captionFontSize");
    const moduleScript = [...example.querySelectorAll('script[type="module"]')]
      .map(script => script.textContent ?? "")
      .join("\n");
    const updates: Array<Record<string, unknown>> = [];
    const canvas = { setConfig: (config: Record<string, unknown>) => updates.push(config) };
    const hexToRgb = (value: string) => [
      Number.parseInt(value.slice(1, 3), 16),
      Number.parseInt(value.slice(3, 5), 16),
      Number.parseInt(value.slice(5, 7), 16),
    ];
    const applyNodeStyle = new Function(
      "canvas",
      "document",
      "hexToRgb",
      `return () => {${getWindowHandlerBody(moduleScript, "applyNodeStyle")}}`,
    )(canvas, example, hexToRgb) as () => void;

    expect(captionFontSize).not.toBeNull();
    expect(captionFontSize?.value).toBe("6");
    captionFontSize!.value = "13";
    applyNodeStyle();
    expect(updates[0].nodeStyle).toMatchObject({ captionFontSize: 13 });
  });

  it("enables outside captions above nodes by default", () => {
    const html = readFileSync(resolve("examples/falkordb-canvas.example.html"), "utf8");
    const example = new DOMParser().parseFromString(html, "text/html");
    const toggle = example.querySelector<HTMLInputElement>("#caption-position-toggle");
    const side = example.querySelector<HTMLSelectElement>("#caption-side");

    expect(toggle?.checked).toBe(true);
    expect(side?.disabled).toBe(false);
    expect(side?.value).toBe("above");
    expect(example.querySelector<HTMLInputElement>("#caption-gap")?.disabled).toBe(false);
  });

  it("blocks applying shared node styles when a glow input is empty", () => {
    const html = readFileSync(resolve("examples/falkordb-canvas.example.html"), "utf8");
    const parsedExample = new DOMParser().parseFromString(html, "text/html");
    const moduleScript = [...parsedExample.querySelectorAll('script[type="module"]')]
      .map(script => script.textContent ?? "")
      .join("\n");
    const updates: Array<Record<string, unknown>> = [];
    const canvas = { setConfig: (config: Record<string, unknown>) => updates.push(config) };
    const hexToRgb = (value: string) => [
      Number.parseInt(value.slice(1, 3), 16),
      Number.parseInt(value.slice(3, 5), 16),
      Number.parseInt(value.slice(5, 7), 16),
    ];
    const applyNodeStyle = new Function(
      "canvas",
      "document",
      "hexToRgb",
      `return () => {${getWindowHandlerBody(moduleScript, "applyNodeStyle")}}`,
    )(canvas, parsedExample, hexToRgb) as () => void;
    const opacity = parsedExample.querySelector<HTMLInputElement>("#ns-selectedGlowOpacity")!;
    opacity.value = "";

    applyNodeStyle();

    expect(opacity.checkValidity()).toBe(false);
    expect(updates).toHaveLength(0);
  });

  it("rejects an empty or negative caption gap when outside captions are enabled", () => {
    const html = readFileSync(resolve("examples/falkordb-canvas.example.html"), "utf8");
    const example = new DOMParser().parseFromString(html, "text/html");
    const gap = example.querySelector<HTMLInputElement>("#caption-gap")!;
    gap.disabled = false;

    gap.value = "";
    expect(gap.checkValidity()).toBe(false);
    gap.value = "-1";
    expect(gap.checkValidity()).toBe(false);
    gap.value = "0";
    expect(gap.checkValidity()).toBe(true);
  });
});
