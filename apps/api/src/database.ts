import { setServers } from "node:dns";
import mongoose from "mongoose";
import { config } from "./config.js";

export async function connectDatabase(): Promise<void> {
  const dnsServers = config.MONGODB_DNS_SERVERS.split(",").map((server) => server.trim()).filter(Boolean);
  if (dnsServers.length) setServers(dnsServers);
  await mongoose.connect(config.MONGODB_URI);
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
