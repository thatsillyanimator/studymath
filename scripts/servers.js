"use strict";

const servers = [];

function addServer(server) {
  if (!server || typeof server.name !== "string") return false;
  servers.push({ id: crypto.randomUUID(), name: server.name.trim() });
  return true;
}
