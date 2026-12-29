# Shelby: MDI Pump Assistant

A React Native (Expo) companion app for people managing diabetes with
multiple daily injections (MDI) instead of an insulin pump. It pulls live
CGM data from xDrip+ or Nightscout, logs treatments to an on-device
database, and runs a real, MDI-adapted port of the oref0 (OpenAPS)
prediction algorithm locally to suggest bolus doses and carbs.

## Features

- **Live CGM feed** from xDrip+'s local Nightscout-compatible server or a
  remote Nightscout instance, with a Bluetooth glucose meter as a second,
  independent source
- **Local oref0-based prediction engine** — IOB, COB, autosens, and
  carb-suggestion math adapted for a fixed long-acting basal dose instead
  of a pump's temp basal, with a bolus wizard that factors all of it in
- **Logbook** of every treatment, basal dose, activity, note, and imported
  reading, with search, quick filters, and day-grouped sections
- **Trends** with Time in Range, an Ambulatory Glucose Profile chart, and
  AI-generated pattern insights from a configurable webhook
- **HealthKit / Health Connect sync** (read-only) for activity and
  nutrition context, plus Nightscout treatment sync for reference
- **Reminders and notifications** for basal doses, backed by background
  sync tasks that keep data fresh even when the app isn't open

## Tech stack

- Expo / React Native + TypeScript
- React Navigation (bottom tabs + native stack), react-native-gesture-handler
- expo-sqlite for on-device storage
- react-native-ble-plx (Bluetooth), react-native-health /
  react-native-health-connect (HealthKit / Health Connect)
- expo-notifications, expo-task-manager, expo-background-fetch
- A vendored, MDI-adapted port of oref0 (OpenAPS) for local predictions
- Jest for unit tests

## Run locally

```bash
npm install
npx expo run:ios      # or: npx expo run:android
```

This app uses several native modules (BLE, HealthKit/Health Connect,
notifications, background fetch), so it needs a dev-client build — plain
Expo Go won't work. `npm run web` starts a browser preview for quick UI
iteration, but it can't exercise SQLite, Bluetooth, or Health data (those
require a real device). Run `npm test` for the unit suite (oref0 port,
bolus math, parsers, and more). For full live demo: https://shelby-diabetes.netlify.app/

## Notes

The IOB (insulin-on-board) model is a deliberately simple linear-decay
curve, not the exponential model most real pumps and loop systems use. It
was the easiest to audit by hand while the rest of the prediction pipeline
was being built out, and it's flagged here on purpose: treat its output as
a reasonable estimate for this project, not something to rely on for real
dosing decisions without revisiting the model first.
