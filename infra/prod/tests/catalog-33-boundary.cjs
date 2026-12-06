// Изолированный источник только для проверки отображения границы суток.
const event = { id: "audit-boundary", title: "Тест даты", city: "Владивосток", venue: "Зал",
  format: "online", startsAt: "2027-03-02T00:15:00+10:00", timezone: "Asia/Vladivostok",
  description: "", speakers: [], program: [], price: "0" };
module.exports = event;
if (require.main === module) require("node:http").createServer((req, res) => {
  const path = new URL(req.url, "http://fixture").pathname;
  const body = { "/api/v1/events": [event], "/api/v1/events/audit-boundary": event,
    "/api/v1/events/audit-boundary/availability": { remaining: 1 } }[path];
  res.writeHead(req.method === "GET" && body ? 200 : 404, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body ?? null));
}).listen(8080);
