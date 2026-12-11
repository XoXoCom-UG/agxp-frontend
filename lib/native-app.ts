"use client";

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * native-app.ts — what the web app may ask of the Android app around it.
 *
 * The app in mobile/ (Capacitor) loads this very site, and its native bridge
 * is present only there: everywhere else isNativeApp() is false and nothing
 * here runs. The plugins are the official @capacitor/app and
 * @capacitor/browser, installed in mobile/; only their shapes are declared
 * here, so the web bundle does not carry their code.
 */

interface AppPlugin {
  addListener(event: "appUrlOpen", cb: (data: { url: string }) => void): Promise<PluginListenerHandle>;
  getLaunchUrl(): Promise<{ url: string } | undefined>;
}

interface BrowserPlugin {
  open(options: { url: string }): Promise<void>;
  close(): Promise<void>;
  addListener(event: "browserFinished", cb: () => void): Promise<PluginListenerHandle>;
}

export const NativeApp = registerPlugin<AppPlugin>("App");
export const NativeBrowser = registerPlugin<BrowserPlugin>("Browser");

export function isNativeApp(): boolean {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
}
