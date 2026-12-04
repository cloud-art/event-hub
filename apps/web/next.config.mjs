export default {
  allowedDevOrigins: [
    ...(process.env.ACCOUNT_WEB_ORIGIN ? [new URL(process.env.ACCOUNT_WEB_ORIGIN).hostname] : []),
    ...(process.env.EVENTHUB_DEV_ALIASES === "1" ? ["127.0.0.1"] : []),
  ],
};
