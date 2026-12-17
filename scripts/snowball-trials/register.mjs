import { registerHooks } from "node:module";

// Use the checkout's TypeScript directly, including its extensionless imports.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (!["ERR_MODULE_NOT_FOUND", "ERR_UNSUPPORTED_DIR_IMPORT"].includes(error.code) || !specifier.startsWith(".")) throw error;
      for (const suffix of [".ts", "/index.ts"]) {
        try {
          return next(specifier + suffix, context);
        } catch (candidate) {
          if (candidate.code !== "ERR_MODULE_NOT_FOUND") throw candidate;
        }
      }
      throw error;
    }
  },
});
