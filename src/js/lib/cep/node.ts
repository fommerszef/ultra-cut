// Abstracted built-in Node.js Modules

const getNodeModule = <T>(name: string): T => {
  try {
    if (typeof window !== "undefined" && (window as any).cep) {
      return require(name);
    }
    if (typeof require === "function") {
      return require(name);
    }
  } catch {
    // ignore
  }
  return {} as T;
};

export const crypto = getNodeModule<typeof import("crypto")>("crypto");
export const assert = getNodeModule<typeof import("assert")>("assert");
export const buffer = getNodeModule<typeof import("buffer")>("buffer");
export const child_process = getNodeModule<typeof import("child_process")>("child_process");
export const cluster = getNodeModule<typeof import("cluster")>("cluster");
export const dgram = getNodeModule<typeof import("dgram")>("dgram");
export const dns = getNodeModule<typeof import("dns")>("dns");
export const domain = getNodeModule<typeof import("domain")>("domain");
export const events = getNodeModule<typeof import("events")>("events");
export const fs = getNodeModule<typeof import("fs")>("fs");
export const http = getNodeModule<typeof import("http")>("http");
export const https = getNodeModule<typeof import("https")>("https");
export const net = getNodeModule<typeof import("net")>("net");
export const os = getNodeModule<typeof import("os")>("os");
export const path = getNodeModule<typeof import("path")>("path");
let _punycode: typeof import("punycode") | null = null;
export const punycode: typeof import("punycode") = new Proxy({} as any, {
  get(_target, prop) {
    if (!_punycode) {
      _punycode = getNodeModule<typeof import("punycode")>("punycode");
    }
    return (_punycode as any)[prop];
  },
});
export const querystring = getNodeModule<typeof import("querystring")>("querystring");
export const readline = getNodeModule<typeof import("readline")>("readline");
export const stream = getNodeModule<typeof import("stream")>("stream");
export const string_decoder = getNodeModule<typeof import("string_decoder")>("string_decoder");
export const timers = getNodeModule<typeof import("timers")>("timers");
export const tls = getNodeModule<typeof import("tls")>("tls");
export const tty = getNodeModule<typeof import("tty")>("tty");
export const url = getNodeModule<typeof import("url")>("url");
export const util = getNodeModule<typeof import("util")>("util");
export const v8 = getNodeModule<typeof import("v8")>("v8");
export const vm = getNodeModule<typeof import("vm")>("vm");
export const zlib = getNodeModule<typeof import("zlib")>("zlib");
