import { defineConfig } from "@kubb/core";
import { pluginOas } from "@kubb/plugin-oas";
import { pluginTs } from "@kubb/plugin-ts";
import { pluginClient } from "@kubb/plugin-client";

const exclude = [
  {
    type: "operationId" as const,
    pattern: /^(confirmEmail|withdrawUnpaidHold|refreshBrowser|.*TokenClient)$/,
  },
];

export default defineConfig({
  input: { path: "../../docs/architecture/account-api.yaml" },
  output: {
    path: process.env.KUBB_OUTPUT ?? "./lib/generated",
    clean: true,
    barrelType: false,
    extension: { ".ts": ".ts" },
  },
  plugins: [
    pluginOas({ validate: true, generators: [] }),
    pluginTs({ exclude, enumType: "asConst", output: { path: "types" } }),
    pluginClient({
      exclude,
      client: "fetch",
      importPath: "../../transport.ts",
      dataReturnType: "full",
      output: { path: "clients" },
    }),
  ],
});
