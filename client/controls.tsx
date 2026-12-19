import { Pressable, Text } from "react-native";
import type { Styles } from "./styles.ts";

// Small themed pieces shared by the Planning and Discover screens.

// tall: the 48 high target the "Needs you" card uses for its secondary controls.
export function Button({ styles, label, onPress, disabled, tall, accessibilityLabel }: { styles: Styles; label: string; onPress: () => void; disabled?: boolean; tall?: boolean; accessibilityLabel?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      {...(accessibilityLabel ? { accessibilityLabel } : {})}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={disabled ? styles.buttonDisabled : tall ? styles.buttonTall : styles.button}
    >
      <Text style={disabled ? styles.text.buttonDisabled : styles.text.button}>{label}</Text>
    </Pressable>
  );
}

export function Pill({ styles, text }: { styles: Styles; text: string }) {
  return <Text style={styles.text.pill}>{text}</Text>;
}
