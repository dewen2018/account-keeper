import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { initSessionScope } from '../core/background/session';
import { registerMessageRouter } from '../core/background/router';
import { enforceIdle } from '../core/background/vault';
import { ALARM_IDLE } from '../core/constants';

export default defineBackground(() => {
  void initSessionScope();
  registerMessageRouter();

  browser.runtime.onInstalled.addListener(() => {
    void ensureAlarm();
  });
  browser.runtime.onStartup.addListener(() => {
    void ensureAlarm();
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== ALARM_IDLE) return;
    void (async () => {
      const locked = await enforceIdle();
      if (locked) await broadcastLocked();
    })();
  });

  void ensureAlarm();
});

async function ensureAlarm(): Promise<void> {
  const existing = await browser.alarms.get(ALARM_IDLE);
  if (!existing) await browser.alarms.create(ALARM_IDLE, { periodInMinutes: 1 });
}

/** 锁库后通知所有内容脚本收起面板 */
async function broadcastLocked(): Promise<void> {
  const tabs = await browser.tabs.query({});
  await Promise.all(
    tabs.map((tab) =>
      tab.id
        ? browser.tabs.sendMessage(tab.id, { type: 'EVENT_LOCKED' }).catch(() => undefined)
        : Promise.resolve(),
    ),
  );
}
