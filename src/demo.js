export class DemoModeManager {
  constructor() {
    this.wasResetRecently = false;
    this.cooldown = 0;
  }

  update(dt, hands, settings, resetFn) {
    if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - dt);
      return;
    }
    if (!settings.demoModeEnabled) return;

    const timeoutReached = hands.hadTrackingOnce && !hands.anyTracked && hands.trackingLostSeconds >= settings.demoTimeoutSeconds;
    if (timeoutReached || hands.doubleClapTriggered) {
      resetFn();
      hands.hadTrackingOnce = false;
      hands.trackingLostSeconds = 0;
      this.cooldown = 3.0;
    }
  }
}
