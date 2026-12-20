import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../lib/ThemeContext';
import { useSwipeTabNavigation } from '../../lib/useSwipeTabNavigation';
import type { SettingsStackParamList } from './SettingsNavigator';

type Props = NativeStackScreenProps<SettingsStackParamList, 'SettingsHome'>;

const CATEGORIES: {
  route: keyof SettingsStackParamList;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
}[] = [
  {
    route: 'Integrations',
    icon: 'link-outline',
    title: 'Integrations',
    subtitle: 'Continuous glucose monitors, glucose meters, Health Connect, smart pens',
  },
  {
    route: 'AccountProfile',
    icon: 'person-outline',
    title: 'Account and Profile',
    subtitle: 'Dosing settings, Time in Range, insulins, additional medications',
  },
  {
    route: 'DisplayTheme',
    icon: 'color-palette-outline',
    title: 'Display and Theme',
    subtitle: 'Dark, light, system sync, font size, time settings',
  },
  {
    route: 'Notifications',
    icon: 'notifications-outline',
    title: 'Notifications and Reminders',
    subtitle: 'What you want to be notified/reminded about and when',
  },
  {
    route: 'DataSharing',
    icon: 'share-social-outline',
    title: 'Data and Sharing',
    subtitle: 'Export, delete data, sharing with care providers',
  },
  {
    route: 'TutorialsHelp',
    icon: 'help-circle-outline',
    title: 'Tutorials and Help',
    subtitle: 'How to use this app and troubleshooting common problems',
  },
];

export function SettingsHomeScreen({ navigation }: Props) {
  const { colors, spacing, radius, fontScale } = useTheme();
  // This is the one Settings screen with no react-navigation header
  // (see SettingsNavigator.tsx's `headerShown: false` for SettingsHome) —
  // every other Settings screen gets its top safe-area inset handled for
  // free by its native-stack header, but this one has to account for the
  // status bar/notch itself. Confirmed running the "Settings" title and
  // first card into the status bar without this.
  const insets = useSafeAreaInsets();
  // Swipes here move between the 4 bottom tabs (Dashboard/Logbook/Trends/
  // Settings), same as Dashboard/Logbook/Trends — but this screen's own
  // `navigation` is the Settings *stack*'s, not the tab navigator's, since
  // SettingsNavigator (a native-stack) is what's actually mounted as the
  // Settings <Tab.Screen>. getParent() reaches that tab navigator instead.
  const swipeGesture = useSwipeTabNavigation(navigation.getParent());

  return (
    // See DashboardScreen's own comment on this same pattern — GestureDetector
    // must wrap a plain View, not the ScrollView directly, or web's
    // touch-action: none blocks native touch scrolling on mobile.
    <GestureDetector gesture={swipeGesture}>
    <View style={[styles.container, { backgroundColor: colors.bg.surface }]}>
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, { padding: spacing.xl, paddingTop: insets.top + spacing.xl, paddingBottom: 120 }]}
    >
      <Text style={[styles.title, { color: colors.text.primary, fontSize: 24 * fontScale, marginBottom: spacing.base }]}>
        Settings
      </Text>

      {CATEGORIES.map((cat) => (
        <Pressable
          key={cat.route}
          onPress={() => navigation.navigate(cat.route as never)}
          style={[
            styles.row,
            {
              backgroundColor: colors.bg.primary,
              borderRadius: radius.lg,
              padding: spacing.base,
              marginBottom: spacing.sm,
            },
          ]}
        >
          <View style={[styles.iconWrap, { backgroundColor: colors.bg.surface }]}>
            <Ionicons name={cat.icon} size={22} color={colors.brand} />
          </View>
          <View style={styles.textWrap}>
            <Text style={[styles.rowTitle, { color: colors.text.primary, fontSize: 16 * fontScale }]}>{cat.title}</Text>
            <Text style={[styles.rowSubtitle, { color: colors.text.tertiary, fontSize: 13 * fontScale }]}>
              {cat.subtitle}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.text.tertiary} />
        </Pressable>
      ))}
    </ScrollView>
    </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  content: {},
  title: {
    fontWeight: '700',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: {
    flex: 1,
  },
  rowTitle: {
    fontWeight: '600',
    marginBottom: 2,
  },
  rowSubtitle: {
    lineHeight: 17,
  },
});
