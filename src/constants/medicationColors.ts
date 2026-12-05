const medicationColors = {
  white: { hex: '#FFFFFF', label: 'Blanco' },
  blue: { hex: '#A8C7FA', label: 'Azul' },
  lightBlue: { hex: '#64B5F6', label: 'Celeste' },
  cyan: { hex: '#26C6DA', label: 'Cian' },
  teal: { hex: '#26A69A', label: 'Verde azulado' },
  green: { hex: '#34A853', label: 'Verde' },
  lightGreen: { hex: '#8BC34A', label: 'Verde claro' },
  yellow: { hex: '#FBBC05', label: 'Amarillo' },
  amber: { hex: '#FFC107', label: 'Ámbar' },
  orange: { hex: '#FF9800', label: 'Naranja' },
  deepOrange: { hex: '#F4511E', label: 'Naranja intenso' },
  red: { hex: '#EA4335', label: 'Rojo' },
  pink: { hex: '#EC407A', label: 'Rosa' },
  purple: { hex: '#AF52DE', label: 'Violeta' },
  deepPurple: { hex: '#7E57C2', label: 'Púrpura' },
  indigo: { hex: '#5C6BC0', label: 'Índigo' },
  brown: { hex: '#8D6E63', label: 'Marrón' },
  gray: { hex: '#78909C', label: 'Gris' },
  black: { hex: '#263238', label: 'Negro' },
} as const;

export type MedicationColor = keyof typeof medicationColors;

export const MEDICATION_COLOR_OPTIONS = medicationColors;

export const MEDICATION_COLOR_CHOICES = Object.entries(medicationColors).map(
  ([value, option]) => ({
    value: value as MedicationColor,
    ...option,
  })
);

export function isMedicationColor(value: string): value is MedicationColor {
  return Object.prototype.hasOwnProperty.call(medicationColors, value);
}
