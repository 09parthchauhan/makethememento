import { relative } from "node:path";

const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

export default function stagedChecks(files) {
  const projectFiles = files.filter((file) => {
    const path = relative(process.cwd(), file).replaceAll("\\", "/");
    return (
      !path.startsWith(".agents/") &&
      !path.startsWith(".factory/skills/") &&
      path !== "docs/architecture.md" &&
      path !== "pnpm-lock.yaml" &&
      path !== "skills-lock.json"
    );
  });
  const code = projectFiles.filter((file) => /\.(?:[cm]?js|tsx?)$/.test(file));
  const formatted = projectFiles.filter((file) =>
    /\.(?:[cm]?js|tsx?|json|css|md|ya?ml)$/.test(file),
  );

  return [
    ...(code.length
      ? [`eslint --max-warnings=0 ${code.map(quote).join(" ")}`]
      : []),
    ...(formatted.length
      ? [`prettier --write ${formatted.map(quote).join(" ")}`]
      : []),
    "corepack pnpm typecheck",
    ...(code.length
      ? [`vitest related --run --passWithNoTests ${code.map(quote).join(" ")}`]
      : []),
  ];
}
