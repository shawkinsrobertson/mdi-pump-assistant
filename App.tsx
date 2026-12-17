import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AppTabBar } from './components/AppTabBar';
import { seedWebDemoData } from './lib/demoSeed';
import { GlucoseProvider } from './lib/GlucoseContext';
import { registerHealthSyncTask } from './lib/tasks/healthSyncTask';
import { registerInsightTask } from './lib/tasks/insightTask';
import { registerNightscoutSyncTask } from './lib/tasks/nightscoutSyncTask';
import { ThemeProvider, useTheme } from './lib/ThemeContext';
import { DashboardScreen } from './screens/DashboardScreen';
import { LogbookScreen } from './screens/LogbookScreen';
import { SettingsNavigator } from './screens/settings/SettingsNavigator';
import { TrendsScreen } from './screens/TrendsScreen';

const Tab = createBottomTabNavigator();

// Split out from App() so it can call useTheme() — the hook needs a
// descendant of ThemeProvider, not the same component that renders the
// provider. Without this, NavigationContainer's own theme (screen/card
// backgrounds shown during transitions, before content mounts) and the
// status bar's icon color stay light-only regardless of the in-app
// Display setting, even though userInterfaceStyle: "automatic" in
// app.json already covers plain OS-level dark mode — this covers the
// case where the app's own setting overrides the system appearance.
function AppNavigator() {
  const { resolvedScheme } = useTheme();
  return (
    <>
      <StatusBar style={resolvedScheme === 'dark' ? 'light' : 'dark'} />
      <NavigationContainer theme={resolvedScheme === 'dark' ? DarkTheme : DefaultTheme}>
        <Tab.Navigator
          screenOptions={{ headerShown: false }}
          tabBar={(props) => <AppTabBar {...props} />}
        >
          <Tab.Screen name="Dashboard" component={DashboardScreen} />
          <Tab.Screen name="Logbook" component={LogbookScreen} />
          <Tab.Screen name="Trends" component={TrendsScreen} />
          <Tab.Screen name="Settings" component={SettingsNavigator} />
        </Tab.Navigator>
      </NavigationContainer>
    </>
  );
}

export default function App() {
  // On web, nothing downstream (GlucoseProvider's hydrate-on-mount,
  // every screen's own DB reads) must mount before the demo seed has
  // actually written its rows — React runs a child's effects before its
  // parent's, so an effect *here* that kicks off seeding runs too late
  // to matter if the provider tree underneath is already mounted and
  // has already hydrated from an empty database. Gating what renders on
  // `seedReady` (true immediately on native, where there's real data
  // from the start) guarantees the provider tree's own first mount only
  // ever happens once seeding has resolved.
  const [seedReady, setSeedReady] = useState(Platform.OS !== 'web');

  useEffect(() => {
    if (Platform.OS === 'web') {
      seedWebDemoData()
        .catch((e) => console.error('Failed to seed web demo data:', e))
        .finally(() => setSeedReady(true));
      return;
    }
    registerInsightTask().catch((e) => console.error('Failed to register background insight task:', e));
    registerHealthSyncTask().catch((e) => console.error('Failed to register background health sync task:', e));
    registerNightscoutSyncTask().catch((e) => console.error('Failed to register background Nightscout sync task:', e));
  }, []);

  if (!seedReady) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F7F7F7' }}>
        <Text style={{ fontSize: 16, color: '#555555' }}>Loading demo…</Text>
      </View>
    );
  }

  return (
    // react-native-gesture-handler's native pan recognizer (used for
    // cross-tab swipe nav — see lib/useSwipeTabNavigation.ts) needs its
    // root view in the tree exactly once, above everything that uses it.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider>
        <GlucoseProvider>
          <AppNavigator />
        </GlucoseProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
