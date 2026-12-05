import { View, type StyleProp, type ViewStyle } from 'react-native';

import { useAppTheme } from '@/components/AppThemeProvider';
import {
  MEDICATION_COLOR_OPTIONS,
  type MedicationColor,
} from '@/src/constants/medicationColors';

interface MedicationColorIndicatorProps {
  color: MedicationColor;
  secondaryColor?: MedicationColor | null;
  size?: number;
  style?: StyleProp<ViewStyle>;
}

export function MedicationColorIndicator({
  color,
  secondaryColor = null,
  size = 20,
  style,
}: MedicationColorIndicatorProps) {
  const { palette } = useAppTheme();
  const accessibilityLabel = secondaryColor
    ? `${MEDICATION_COLOR_OPTIONS[color].label} y ${MEDICATION_COLOR_OPTIONS[secondaryColor].label}`
    : MEDICATION_COLOR_OPTIONS[color].label;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Color del medicamento: ${accessibilityLabel}`}
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: palette.outline,
          flexDirection: 'row',
          backgroundColor: MEDICATION_COLOR_OPTIONS[color].hex,
        },
        style,
      ]}
    >
      {secondaryColor ? (
        <>
          <View
            style={{
              flex: 1,
              backgroundColor: MEDICATION_COLOR_OPTIONS[color].hex,
            }}
          />
          <View
            style={{
              flex: 1,
              backgroundColor: MEDICATION_COLOR_OPTIONS[secondaryColor].hex,
            }}
          />
        </>
      ) : null}
    </View>
  );
}
