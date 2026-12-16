import { isAbsolute, relative, resolve, sep } from "node:path";
import modules from "./production-env.json" with { type: "json" };

function outsideRepository(url) {
  __SQLITE_PATH__
}

function httpUrl(value) {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  return __HTTP_PROTOCOL__;
}

function valid(field, value) {
  switch (field.format) {
    case "string":
    case "nonempty":
      return value.length > 0;

    case "sqlite":
      return !outsideRepository(value);

    case "trimmed":
      return value.trim().length > 0;

    case "secret":
      return value.trim().length >= field.minimum;

    case "url":
      return URL.canParse(value.trim());

    case "http-url":
      return httpUrl(value.trim());
    __CALLBACK_URL__
    __REDIS_URL__

    case "web-origin":
      return (
        URL.canParse(value.trim()) &&
        value.split(",").every((part) => !part.trim() || httpUrl(part.trim()))
      );

    default:
      return false;
  }
}

for (const [name, fields] of Object.entries(modules))
  for (const field of fields) {
    const value = process.env[field.name];
    if (value && valid(field, value)) continue;

    const reason = value ? "invalid" : "missing";
    console.error(`${name}: ${field.name} is ${reason}.`);
    process.exitCode = 1;
  }
