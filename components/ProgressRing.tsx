import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { useAppTheme } from './AppThemeProvider';

interface ProgressRingProps {
  progress: number | null;
  size?: number;
  strokeWidth?: number;
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);

export function ProgressRing({
  progress,
  size = 92,
  strokeWidth = 9,
}: ProgressRingProps) {
  const { colorScheme, palette } = useAppTheme();
  const center = size / 2;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const normalizedProgress =
    progress === null ? null : Math.max(0, Math.min(1, progress));
  const progressValue = useSharedValue(normalizedProgress ?? 0);
  const completionValue = useSharedValue(0);
  const progressAnimatedProps = useAnimatedProps(() => ({
    strokeDasharray: `${circumference * progressValue.value} ${circumference}`,
  }));
  const centerColor = colorScheme === 'dark' ? '#000000' : '#FFFFFF';
  const confirmationColor = colorScheme === 'dark' ? '#000000' : '#FFFFFF';
  const checkScale = size / 92;
  const checkStartX = center - 15 * checkScale;
  const checkStartY = center;
  const checkMiddleX = center - 3 * checkScale;
  const checkMiddleY = center + 12 * checkScale;
  const checkEndX = center + 17 * checkScale;
  const checkEndY = center - 12 * checkScale;
  const checkLength =
    Math.hypot(
      checkMiddleX - checkStartX,
      checkMiddleY - checkStartY
    ) +
    Math.hypot(checkEndX - checkMiddleX, checkEndY - checkMiddleY);
  const checkAnimatedProps = useAnimatedProps(() => ({
    strokeDashoffset: checkLength * (1 - completionValue.value),
  }));
  const completedCircleAnimatedProps = useAnimatedProps(() => ({
    fillOpacity: completionValue.value,
  }));

  useEffect(() => {
    if (normalizedProgress === 1) {
      progressValue.value = withTiming(
        1,
        {
          duration: 480,
          easing: Easing.out(Easing.cubic),
        },
        (finished) => {
          if (finished) {
            completionValue.value = withTiming(1, {
              duration: 260,
              easing: Easing.out(Easing.quad),
            });
          }
        }
      );
      return;
    }

    // Shared values are intentionally mutated to drive SVG animation on the UI thread.
    // eslint-disable-next-line react-hooks/immutability
    completionValue.value = withTiming(0, { duration: 120 });
    progressValue.value = withTiming(normalizedProgress ?? 0, {
      duration: 280,
      easing: Easing.out(Easing.quad),
    });
  }, [completionValue, normalizedProgress, progressValue]);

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
        {normalizedProgress !== null && normalizedProgress > 0 ? (
          <AnimatedCircle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={palette.googleGreen}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDashoffset={0}
            transform={`rotate(-90 ${center} ${center})`}
            animatedProps={progressAnimatedProps}
          />
        ) : null}
        <Circle
          cx={center}
          cy={center}
          r={radius - strokeWidth / 2}
          fill={centerColor}
        />
        <AnimatedCircle
          cx={center}
          cy={center}
          r={size / 2}
          fill={palette.googleGreen}
          animatedProps={completedCircleAnimatedProps}
        />
        <AnimatedPath
          d={`M ${checkStartX} ${checkStartY} L ${checkMiddleX} ${checkMiddleY} L ${checkEndX} ${checkEndY}`}
          fill="none"
          stroke={confirmationColor}
          strokeWidth={4.5 * checkScale}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={checkLength}
          animatedProps={checkAnimatedProps}
        />
      </Svg>
    </View>
  );
}
