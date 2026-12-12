import { defineConfig } from "vitest/config";
import suites from "./tsconfig.engine-tests.json" with { type: "json" };
import three from "./tsconfig.engine-three.json" with { type: "json" };

// Use the same explicit inventory for execution and static checks. Some other
// suites depend on example games that aren't distributed with this checkout.
export default defineConfig({
  test: {
    maxWorkers: 2,
    projects: ["headless", "presentation", "browser", "three"].map(name => ({
      test: {
        name: "engine-" + name,
        environment: "node",
        include: name === "three" ? three.include.filter(file => file.endsWith(".test.ts")) : suites.include.filter(file => {
          if (file.startsWith("packages/game-simulation/")) return name === "headless";
          if (file.includes("/presentation/")) return name === "presentation";
          return name === "browser";
        }),
      },
    })),
  },
});
