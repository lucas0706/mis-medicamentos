import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useAppTheme } from './AppThemeProvider';

interface ProgressRingProps {
  progress: number | null;
  size?: number;
  strokeWidth?: number;
}

const PROGRESS_COLORS = [
  'googleBlue',
  'googleRed',
  'googleYellow',
  'googleGreen',
] as const;

export function ProgressRing({
  progress,
  size = 92,
  strokeWidth = 9,
}: ProgressRingProps) {
  const { palette } = useAppTheme();
  const center = size / 2;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const gap = strokeWidth * 0.8;
  const normalizedProgress =
    progress === null ? null : Math.max(0, Math.min(1, progress));
  const arcLength =
    normalizedProgress === null
      ? 0
      : ((circumference - gap * PROGRESS_COLORS.length) /
          PROGRESS_COLORS.length) *
        normalizedProgress;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={
        normalizedProgress === null
          ? 'Anillo de progreso sin datos'
          : `Progreso diario: ${Math.round(normalizedProgress * 100)} por ciento`
      }
      style={{ width: size, height: size }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={palette.surfaceVariant}
          strokeWidth={strokeWidth}
        />
        {normalizedProgress !== null &&
          arcLength > 0 &&
          PROGRESS_COLORS.map((colorName, index) => (
            <Circle
              key={colorName}
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke={palette[colorName]}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={`${arcLength} ${circumference - arcLength}`}
              strokeDashoffset={-(circumference / PROGRESS_COLORS.length) * index}
              transform={`rotate(-90 ${center} ${center})`}
            />
          ))}
      </Svg>
    </View>
  );
}
