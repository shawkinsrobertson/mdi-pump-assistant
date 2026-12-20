import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityLogModal } from '../components/ActivityLogModal';
import { BolusWizardCard } from '../components/BolusWizardCard';
import { CarbsLogModal } from '../components/CarbsLogModal';
import { CHART_RIGHT_PADDING_RATIO, GlucoseChart, type ChartMarker, type ChartPoint } from '../components/GlucoseChart';
import { InsulinLogModal } from '../components/InsulinLogModal';
import { NotesLogModal } from '../components/NotesLogModal';
import { PredictionCallout } from '../components/PredictionCallout';
import { PredictionModal } from '../components/PredictionModal';
import { Card } from '../components/ui/Card';
import { getRecentActivities } from '../lib/db/activities';
import { getReadingsSince } from '../lib/db/glucoseReadings';
import { getRecentNoteEntries } from '../lib/db/noteEntries';
import { getRecentTreatments } from '../lib/db/treatments';
import { useGlucose } from '../lib/GlucoseContext';
import { arrowForDirection, bgColor, formatDelta, formatMinutesAgo, isStale } from '../lib/glucose';
import { usePrediction } from '../lib/oref/usePrediction';
import { glucoseSourceLabel, useSettings } from '../lib/settings';
import { BASAL_REMINDER_DATA_TYPE } from '../lib/tasks/basalReminders';
import { quickActionStyle, withAlpha } from '../lib/theme';
import { useTheme } from '../lib/ThemeContext';
import { useSwipeTabNavigation } from '../lib/useSwipeTabNavigation';

const MARKER_FETCH_COUNT = 50;

// Cycled by tapping the chart, per the user's request to make 6/12/24h
// views reachable without a separate control. The DB (not the poll-bounded
// in-memory `history` from GlucoseContext) is queried for whichever window
// is selected, since xDrip+'s own poll only ever fetches its most recent
// ~144 readings — see lib/db/glucoseReadings.ts's retention comment.
const CHART_WINDOWS_HOURS = [3, 6, 12, 24] as const;

// How far ahead to draw the dashed prediction line — a near-term lead-in
// rather than oref0's full internal projection (which runs out to 4h),
// since a forecast that far out stops being a useful "leading" indicator.
const PREDICTION_HORIZON_POINTS = 12; // 12 * 5min = 60 minutes past predBGs[0]

export function DashboardScreen({ navigation }: { navigation: NavigationProp<ParamListBase> }) {
  const { current, glucoseSource, cgmStatus, cgmError } = useGlucose();
  const sourceLabel = glucoseSourceLabel(glucoseSource);
  const { colors, spacing, iconSize, fontScale, display } = useTheme();
  const styles = useMemo(() => makeStyles(colors, spacing, fontScale), [colors, spacing, fontScale]);
  // Light gray for Nightscout (a neutral, low-key source), a distinct
  // non-alert red for xDrip+ (see accent.xdrip's own comment in
  // lib/theme.ts for why it's deliberately not status.danger) — this
  // used to be a static "CGM — xDrip+" label that never reflected the
  // actual configured source once Nightscout became an option.
  const sourceBadgeColor = glucoseSource === 'nightscout' ? colors.text.tertiary : colors.accent.xdrip;
  const [settings] = useSettings();
  const displayName = settings.name?.trim() || 'User';
  const swipeGesture = useSwipeTabNavigation(navigation);
  const insets = useSafeAreaInsets();

  const [predictionVisible, setPredictionVisible] = useState(false);
  const [carbsVisible, setCarbsVisible] = useState(false);
  const [insulinVisible, setInsulinVisible] = useState(false);
  const [insulinInitialMode, setInsulinInitialMode] = useState<'bolus' | 'basal'>('bolus');
  const [activityVisible, setActivityVisible] = useState(false);
  const [notesVisible, setNotesVisible] = useState(false);
  const [markers, setMarkers] = useState<ChartMarker[]>([]);
  const [refreshToken, setRefreshToken] = useState(0);
  const [windowHours, setWindowHours] = useState<(typeof CHART_WINDOWS_HOURS)[number]>(3);
  const [chartHistory, setChartHistory] = useState<ChartPoint[]>([]);

  // A basal reminder notification (see lib/tasks/basalReminders.ts) opens
  // this same Insulin modal straight into Basal mode instead of a
  // separate screen — tapping it never logs anything by itself, the
  // person still reviews and confirms here like any other entry.
  const openBasalFromReminder = useCallback(() => {
    setInsulinInitialMode('basal');
    setInsulinVisible(true);
  }, []);

  useEffect(() => {
    const isBasalReminder = (data: unknown) =>
      !!data && typeof data === 'object' && (data as Record<string, unknown>).type === BASAL_REMINDER_DATA_TYPE;

    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response && isBasalReminder(response.notification.request.content.data)) {
          openBasalFromReminder();
        }
      })
      .catch(() => {
        // Not available on every platform (e.g. web has no notification
        // tray to have been launched from) — nothing to recover from,
        // just don't leave an unhandled rejection behind.
      });

    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      if (isBasalReminder(response.notification.request.content.data)) {
        openBasalFromReminder();
      }
    });
    return () => subscription.remove();
  }, [openBasalFromReminder]);

  const prediction = usePrediction(refreshToken);

  const cycleWindow = useCallback(() => {
    setWindowHours((h) => {
      const i = CHART_WINDOWS_HOURS.indexOf(h);
      return CHART_WINDOWS_HOURS[(i + 1) % CHART_WINDOWS_HOURS.length];
    });
  }, []);

  // Reads straight from the DB rather than GlucoseContext's in-memory
  // `history` — that buffer is truncated to xDrip+'s own poll size
  // (count=144) and can't reliably cover a 12h/24h window. Re-fetches
  // whenever the window changes or a new reading arrives (current.date
  // changing is the signal a poll landed).
  useEffect(() => {
    let cancelled = false;
    getReadingsSince(Date.now() - windowHours * 60 * 60 * 1000)
      .then((readings) => {
        if (cancelled) return;
        setChartHistory(readings.map((r) => ({ time: r.date, sgv: r.sgv })));
      })
      .catch(() => {
        // Non-critical — chart just won't update for this refresh.
      });
    return () => {
      cancelled = true;
    };
  }, [windowHours, current?.date]);

  const predicted = useMemo<ChartPoint[]>(() => {
    if (prediction.result?.status !== 'ok' || !prediction.result.predBGs || !current) return [];
    return prediction.result.predBGs.slice(0, PREDICTION_HORIZON_POINTS).map((sgv, i) => ({
      time: current.date + (i + 1) * 5 * 60 * 1000,
      sgv,
    }));
  }, [prediction.result, current]);

  const refetchMarkers = useCallback(() => {
    Promise.all([
      getRecentTreatments(MARKER_FETCH_COUNT),
      getRecentActivities(MARKER_FETCH_COUNT),
      getRecentNoteEntries(MARKER_FETCH_COUNT),
    ])
      .then(([treatments, activities, notes]) => {
        const treatmentMarkers: ChartMarker[] = treatments.map((t) => ({
          time: new Date(t.createdAt).getTime(),
          ...(t.carbs != null ? quickActionStyle(colors, 'carbs') : quickActionStyle(colors, 'insulin')),
        }));
        const activityMarkers: ChartMarker[] = activities.map((a) => ({
          time: new Date(a.loggedAt).getTime(),
          ...quickActionStyle(colors, 'activity'),
        }));
        const noteMarkers: ChartMarker[] = notes.map((n) => ({
          time: new Date(n.loggedAt).getTime(),
          ...quickActionStyle(colors, 'note'),
        }));
        setMarkers([...treatmentMarkers, ...activityMarkers, ...noteMarkers]);
      })
      .catch(() => {
        // Non-critical — markers just won't show for this refresh.
      });
  }, [colors]);

  // Shared refresh for anything that changes after a log action: chart
  // markers and the prediction callout/IOB-COB stat (a new treatment or
  // basal dose can change IOB/COB, which changes the suggestion).
  const refreshAfterLog = useCallback(() => {
    refetchMarkers();
    setRefreshToken((t) => t + 1);
  }, [refetchMarkers]);

  useFocusEffect(
    useCallback(() => {
      refreshAfterLog();
    }, [refreshAfterLog]),
  );

  // IOB/COB decay over time even with no new treatments logged — before
  // this, the prediction only ever recomputed on screen focus or right
  // after logging something, so the displayed IOB/COB silently went
  // stale while someone just sat on this screen watching it (bug report:
  // "doesn't reflect entered treatments and decay"). A plain timer, not
  // tied to the CGM poll, since IOB decay is purely a function of time +
  // dose history and shouldn't stop just because the CGM feed does.
  useEffect(() => {
    const timer = setInterval(() => setRefreshToken((t) => t + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  const iobCob = prediction.result?.status === 'ok' ? prediction.result : null;
  // Distinguishes "still loading" (render nothing, matches the brief
  // flash PredictionCallout already treats as invisible) from "checked,
  // but there's genuinely no IOB/COB to show" (settings-incomplete or
  // no-glucose-data) — the latter used to render nothing at all here,
  // which read as "IOB/COB is just gone," not "unavailable for a reason."
  // PredictionCallout below the chart already explains why in full
  // sentences; this is just this compact stat row's own "—" placeholder
  // so it's never silently blank once the first check completes.
  const iobCobUnavailable = prediction.checked && iobCob === null;

  return (
    // GestureDetector must wrap a plain View here, not the ScrollView
    // directly — on web, react-native-gesture-handler sets touch-action:
    // none on its immediate child's DOM node, which blocks native touch
    // scrolling on mobile browsers when that child is the scrollable
    // element itself (desktop testing doesn't catch this: mouse-wheel
    // scroll isn't touch-action-gated). LogbookScreen's SectionList never
    // had this problem because it was already nested inside a plain View
    // rather than being GestureDetector's direct child.
    <GestureDetector gesture={swipeGesture}>
    <View style={styles.container}>
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xl }]}
    >
      <View style={styles.welcomeRow}>
        <Image source={require('../assets/dashboard-icon.png')} style={styles.avatarIcon} />
        <Text style={styles.welcome}>Welcome, {displayName}</Text>
      </View>

      <Card style={styles.readingCard}>
        <View style={styles.cardHeaderRow}>
          <View style={[styles.sourceBadge, { backgroundColor: withAlpha(sourceBadgeColor, 0.14) }]}>
            <Ionicons name="water-outline" size={14} color={sourceBadgeColor} />
            <Text style={[styles.sourceBadgeText, { color: sourceBadgeColor }]}>{sourceLabel}</Text>
          </View>
          {iobCob && (
            <View style={styles.iobCobRow}>
              <View style={styles.iobCobItem}>
                <Text style={styles.iobCobLabel}>IOB</Text>
                <Text style={styles.iobCobValue}>{iobCob.iob.toFixed(2)} U</Text>
              </View>
              <View style={styles.iobCobItem}>
                <Text style={styles.iobCobLabel}>COB</Text>
                {iobCob.cobPending ? (
                  <Text style={styles.iobCobValue}>— g</Text>
                ) : (
                  <Text style={styles.iobCobValue}>{iobCob.mealCOB} g</Text>
                )}
                {iobCob.cobPending && <Text style={styles.iobCobCaption}>waiting on CGM data</Text>}
              </View>
            </View>
          )}
          {iobCobUnavailable && (
            <View style={styles.iobCobRow}>
              <View style={styles.iobCobItem}>
                <Text style={styles.iobCobLabel}>IOB</Text>
                <Text style={styles.iobCobValue}>— U</Text>
              </View>
              <View style={styles.iobCobItem}>
                <Text style={styles.iobCobLabel}>COB</Text>
                <Text style={styles.iobCobValue}>— g</Text>
              </View>
            </View>
          )}
        </View>

        {current === null && cgmStatus === 'loading' && <ActivityIndicator size="large" color={colors.text.label} />}

        {current !== null && (
          <>
            <View style={styles.readingBlock}>
              <View style={styles.headerRow}>
                <Text style={[styles.glucose, { color: bgColor(current.sgv, colors) }]}>{current.sgv}</Text>
                <View style={styles.arrowDeltaCol}>
                  <Text style={styles.arrow}>{arrowForDirection(current.direction)}</Text>
                  <Text style={styles.delta}>{formatDelta(current.delta)}</Text>
                </View>
              </View>
              <Text style={styles.unit}>mg/dL</Text>
            </View>

            <View style={styles.chartWrap}>
              <View style={styles.chartOverlayRow}>
                {isStale(current) && <Text style={styles.staleBadge}>STALE</Text>}
                <Text style={styles.minAgo}>{formatMinutesAgo(current.date)}</Text>
              </View>
              <GlucoseChart
                history={chartHistory}
                markers={markers}
                predicted={predicted}
                windowHours={windowHours}
                timeFormat={display.timeFormat}
                colors={colors}
                onPress={cycleWindow}
              />
            </View>
            <PredictionCallout
              onPress={() => setPredictionVisible(true)}
              result={prediction.result}
              error={prediction.error}
              checked={prediction.checked}
            />
          </>
        )}

        {current === null && cgmStatus === 'no-data' && (
          <Text style={styles.message}>No recent CGM data from {sourceLabel}.</Text>
        )}

        {current === null && cgmStatus === 'error' && (
          <>
            <Text style={styles.error}>Failed to reach {sourceLabel}</Text>
            <Text style={styles.errorDetail}>{cgmError}</Text>
            {glucoseSource === 'xdrip' && (
              <Text style={styles.hint}>
                If this URL works in the phone browser but not here, check that
                usesCleartextTraffic is enabled in app.json and rebuild the dev
                client.
              </Text>
            )}
          </>
        )}

        {current !== null && cgmStatus === 'error' && (
          <Text style={styles.cgmNote}>
            {sourceLabel} poll failing: {cgmError}
          </Text>
        )}
      </Card>

      <Card style={styles.quickActionsCard}>
        <Text style={styles.cardTitle}>Quick Actions</Text>
        <View style={styles.quickActionsRow}>
          <QuickActionButton
            label="Carbs"
            color={quickActionStyle(colors, 'carbs').color}
            onPress={() => setCarbsVisible(true)}
            styles={styles}
            icon={<Ionicons name="nutrition-outline" size={iconSize.base} color={quickActionStyle(colors, 'carbs').color} />}
          />
          <QuickActionButton
            label="Insulin"
            color={quickActionStyle(colors, 'insulin').color}
            onPress={() => setInsulinVisible(true)}
            styles={styles}
            icon={<MaterialCommunityIcons name="needle" size={iconSize.base} color={quickActionStyle(colors, 'insulin').color} />}
          />
          <QuickActionButton
            label="Activity"
            color={quickActionStyle(colors, 'activity').color}
            onPress={() => setActivityVisible(true)}
            styles={styles}
            icon={<Ionicons name="walk-outline" size={iconSize.base} color={quickActionStyle(colors, 'activity').color} />}
          />
          <QuickActionButton
            label="Notes"
            color={quickActionStyle(colors, 'note').color}
            onPress={() => setNotesVisible(true)}
            styles={styles}
            icon={<Ionicons name="create-outline" size={iconSize.base} color={quickActionStyle(colors, 'note').color} />}
          />
        </View>
      </Card>

      <BolusWizardCard currentBG={current?.sgv ?? null} onLogged={refreshAfterLog} />

      <PredictionModal visible={predictionVisible} onClose={() => setPredictionVisible(false)} />
      <CarbsLogModal visible={carbsVisible} onClose={() => setCarbsVisible(false)} onLogged={refreshAfterLog} />
      <InsulinLogModal
        visible={insulinVisible}
        onClose={() => {
          setInsulinVisible(false);
          setInsulinInitialMode('bolus');
        }}
        onLogged={refreshAfterLog}
        initialMode={insulinInitialMode}
      />
      <ActivityLogModal visible={activityVisible} onClose={() => setActivityVisible(false)} onLogged={refreshAfterLog} />
      <NotesLogModal visible={notesVisible} onClose={() => setNotesVisible(false)} onLogged={refreshAfterLog} />
    </ScrollView>
    </View>
    </GestureDetector>
  );
}

function QuickActionButton({
  label,
  color,
  icon,
  onPress,
  styles,
}: {
  label: string;
  color: string;
  icon: ReactNode;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <Pressable style={styles.quickActionButton} onPress={onPress}>
      {icon}
      <Text style={[styles.quickActionLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

function makeStyles(
  colors: ReturnType<typeof useTheme>['colors'],
  spacing: ReturnType<typeof useTheme>['spacing'],
  fontScale: number,
) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg.surface,
    },
    scroll: {
      flex: 1,
    },
    content: {
      flexGrow: 1,
      justifyContent: 'center',
      padding: spacing.xl,
      paddingBottom: 120,
      alignItems: 'center',
    },
    welcomeRow: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginBottom: spacing.base,
    },
    // The app's own icon (not a user/profile avatar — this app has no
    // account-photo concept) placed to the left of the welcome message.
    // assets/dashboard-icon.png is a PNG extracted from the app's real
    // favicon.ico (256x256 frame) rather than requiring the .ico directly:
    // Metro doesn't treat .ico as an asset type by default, and even if it
    // did, iOS's UIImage / Android's Bitmap decoders don't parse the
    // multi-resolution ICO container format — only a real bitmap image
    // (PNG/JPG/etc.) renders reliably in a React Native <Image>.
    avatarIcon: {
      width: 32,
      height: 32,
    },
    welcome: {
      flexShrink: 1,
      fontSize: 24 * fontScale,
      fontWeight: '700',
      color: colors.text.primary,
    },
    readingCard: {
      width: '100%',
      alignItems: 'stretch',
    },
    readingBlock: {
      alignItems: 'flex-start',
    },
    quickActionsCard: {
      width: '100%',
      marginTop: spacing.base,
    },
    cardHeaderRow: {
      width: '100%',
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
    },
    iobCobRow: {
      flexDirection: 'row',
      gap: spacing.base,
    },
    iobCobItem: {
      alignItems: 'flex-end',
    },
    iobCobLabel: {
      fontSize: 11 * fontScale,
      color: colors.text.quaternary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    iobCobValue: {
      fontSize: 15 * fontScale,
      fontWeight: '700',
      color: colors.text.primary,
    },
    iobCobCaption: {
      fontSize: 10 * fontScale,
      color: colors.text.quaternary,
    },
    cardTitle: {
      fontSize: 16 * fontScale,
      fontWeight: '700',
      color: colors.text.primary,
      marginBottom: spacing.md,
    },
    quickActionsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    quickActionButton: {
      alignItems: 'center',
      gap: spacing.xs,
      flex: 1,
    },
    quickActionLabel: {
      fontSize: 13 * fontScale,
      fontWeight: '600',
    },
    sourceBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      alignSelf: 'flex-start',
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    sourceBadgeText: {
      fontSize: 12 * fontScale,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
    },
    glucose: {
      // Deliberately smaller than the reference mockup's 96pt — the chart
      // is meant to be this card's focal point, not the number.
      fontSize: 60 * fontScale,
      fontWeight: 'bold',
    },
    arrowDeltaCol: {
      alignItems: 'flex-start',
      marginTop: 8,
    },
    arrow: {
      fontSize: 26 * fontScale,
      fontWeight: '600',
      color: colors.text.primary,
    },
    delta: {
      fontSize: 13 * fontScale,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    unit: {
      fontSize: 16 * fontScale,
      color: colors.text.secondary,
      marginBottom: 8,
      // The glucose number's line box has empty space below the digits
      // beyond their visible ink (ordinary font metrics, not a bug) — a
      // negative marginTop closes that down to a tight ~4px gap between
      // the number and "mg/dL" instead of the much larger gap the raw
      // line box would otherwise leave.
      marginTop: -12,
      // The "1" glyph has a lot of built-in left bearing (its ink sits
      // well right of the box edge), while "mg/dL"'s "m" doesn't —
      // pixel-aligning both at x=0 left "mg/dL" looking like it hangs out
      // further left than the number above it. This nudges it to match
      // the number's visual (not box) left edge instead.
      marginLeft: 5,
    },
    chartOverlayRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 8,
      marginBottom: 4,
      // Matches the chart's own right-side SVG padding so "min ago" lines
      // up over the plotted line/bands, not the card's raw right edge
      // (which the plot itself never reaches).
      paddingRight: `${CHART_RIGHT_PADDING_RATIO * 100}%`,
    },
    minAgo: {
      fontSize: 13 * fontScale,
      color: colors.text.tertiary,
    },
    staleBadge: {
      fontSize: 11 * fontScale,
      fontWeight: '700',
      color: colors.status.danger,
      borderWidth: 1,
      borderColor: colors.status.danger,
      borderRadius: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
      letterSpacing: 0.5,
    },
    chartWrap: {
      width: '100%',
    },
    message: {
      fontSize: 18 * fontScale,
      color: colors.text.tertiary,
      textAlign: 'center',
    },
    error: {
      fontSize: 20 * fontScale,
      color: colors.status.danger,
      fontWeight: 'bold',
      marginBottom: 8,
    },
    errorDetail: {
      fontSize: 14 * fontScale,
      color: colors.status.danger,
      marginBottom: 12,
      textAlign: 'center',
    },
    hint: {
      fontSize: 13 * fontScale,
      color: colors.text.tertiary,
      textAlign: 'center',
      lineHeight: 18,
    },
    cgmNote: {
      fontSize: 12 * fontScale,
      color: colors.status.danger,
      textAlign: 'center',
      marginTop: 8,
    },
  });
}
