const fs = require("node:fs");
const { resolve, extname } = require("node:path");
module.exports = async (renderer, files, fromOrca) => {
  const postcss = fromOrca("postcss");
  const { compile, optimize } = fromOrca("@tailwindcss/node");
  const { Scanner } = fromOrca("@tailwindcss/oxide");
  const base = resolve(renderer, "assets");
  const css = postcss.parse(fs.readFileSync(resolve(base, "main.css"), "utf8"));
  const root = postcss.root();
  for (const node of css.nodes) {
    if (
      node.type === "atrule" &&
      ((node.name === "import" && /tailwindcss|tw-animate-css|scrollbar-sleek/.test(node.params)) ||
        ["custom-variant", "theme"].includes(node.name) ||
        (node.name === "utility" && node.params === "scrollbar-none") ||
        (node.name === "layer" && node.params === "base"))
    )
      root.append(node.clone());
    if (
      node.type === "rule" &&
      (node.selectors.some((s) => s === ":root" || s === ".dark") ||
        /jump-palette-item|data-suppress-initial-focus-ring|data-agent-launch-setup|popover-content/.test(
          node.selector,
        ))
    )
      root.append(node.clone());
  }
  root.walkRules("body", (rule) => {
    rule.selector = ":scope";
    rule.walkDecls((decl) => {
      if (
        ![
          "font-family",
          "letter-spacing",
          "-webkit-font-smoothing",
          "-moz-osx-font-smoothing",
          "color",
        ].includes(decl.prop)
      )
        decl.remove();
    });
    rule.walkAtRules("apply", (node) => node.remove());
    rule.append("font-size:1rem;line-height:1.5;color:var(--foreground)");
  });
  const compiler = await compile(root.toString(), { base, onDependency() {} });
  const scanner = new Scanner({ sources: [] });
  const candidates = scanner.scanFiles(
    files.map((file) => ({
      content: fs.readFileSync(file, "utf8"),
      extension: extname(file).slice(1),
    })),
  );
  const output = postcss.parse(compiler.build(candidates));
  const scope = postcss.atRule({ name: "scope", params: "([data-grid-picker])" });
  const final = postcss.root();
  for (const node of [...output.nodes]) {
    if (node.type === "atrule" && (node.name === "property" || node.name === "keyframes"))
      final.append(node);
    else scope.append(node);
  }
  scope.walkRules((rule) => {
    rule.selector = rule.selector
      .replaceAll(":root", ":scope")
      .replace(/(^|,\s*)\.dark(?=$|,|\s)/g, "$1:scope.dark")
      .replace(/^html,\s*:host$/, ":scope");
    if (rule.selector.startsWith(":scope") || rule.selector.startsWith(".dark")) {
      rule.walkDecls(
        /^--(?:primary|foreground|background|accent|border|ring|input|card|popover|muted|destructive|secondary|floating|chat)(?:-|$)/,
        (decl) => {
          decl.value = "var(--orca-" + decl.prop.slice(2) + ", " + decl.value + ")";
        },
      );
    }
  });
  scope.append(
    postcss.parse(`
    :scope { font-family:var(--orca-font-sans,var(--app-font-family)); }
    :scope[data-grid-picker=trigger] { display:flex; min-width:0; max-width:min(18rem, 50cqw); margin-left:auto; }
    :scope[data-grid-picker=trigger][hidden] { display:none; }
    :scope[data-grid-picker=trigger] button { min-width:0; max-width:100%; }
    :scope[data-grid-picker=portal] { position:relative; z-index:95; height:0; flex:none; }
    @container (max-width:340px) {
      :scope[data-grid-picker=trigger] [data-composer-label] { visibility:hidden; position:absolute; width:max-content; }
      :scope[data-grid-picker=trigger] [data-composer-compact-icon] { display:block; }
    }
  `),
  );
  final.append(scope);
  return optimize(final.toString(), { minify: true }).code;
};
