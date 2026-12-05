# MIS MEDICAMENTOS - Instrucciones del proyecto

## Objetivo
Aplicación Android para gestionar medicamentos, horarios, recordatorios,
registro de tomas e inventario. La experiencia debe ser moderna, clara,
confiable y fácil de utilizar.

## Stack tecnológico
- Expo SDK 58
- React Native 0.88
- React 19
- TypeScript estricto
- Expo Router
- SQLite mediante expo-sqlite
- React Native Paper
- React Native Safe Area Context
- React Native SVG
- Expo Notifications
- Plus Jakarta Sans mediante expo-google-fonts

## Diseño visual
- Seguir la maqueta visual original proporcionada por el usuario.
- Estética Material Design 3 / Google Material You.
- Tipografía Plus Jakarta Sans:
  - Regular 400
  - Medium 500
  - SemiBold 600
  - Bold 700
- Encabezado principal:
  - Título: "Mis Medicamentos"
  - Subtítulo: "Tu salud, organizada."
- Iconografía principal: MaterialCommunityIcons.
- MaterialIcons como complemento.
- Priorizar iconos de estilo Rounded.
- Diseño limpio, geométrico, moderno y consistente.
- Respetar jerarquías tipográficas, espaciados, radios y colores de la maqueta.
- No inventar una identidad visual diferente.

## Navegación prevista
- Hoy
- Historial
- Botiquín

## Funcionalidad existente
Antes de modificar código, inspeccionar los módulos existentes.

La aplicación ya contiene lógica de:
- Base de datos SQLite.
- Repositorios de medicamentos, horarios y tomas.
- Registro y reversión de tomas.
- Descuento y restitución de stock.
- Generación de dosis programadas.
- Notificaciones y acciones interactivas.
- Sincronización de recordatorios.
- Inicialización de la aplicación.

Estos módulos son funcionalidad existente y deben preservarse.

## Reglas obligatorias
1. No reemplazar la arquitectura existente.
2. No eliminar ni reescribir lógica de negocio para simplificar la UI.
3. No modificar esquemas SQLite ni migraciones sin justificación y autorización.
4. No cambiar identificadores de notificaciones ni canales existentes.
5. No instalar dependencias sin explicar previamente por qué son necesarias.
6. No modificar configuración nativa ni generar APK sin autorización.
7. No introducir componentes web en la aplicación nativa.
8. Mantener TypeScript estricto.
9. Reutilizar componentes y servicios existentes.
10. No introducir datos ficticios como si fueran datos reales.

## Forma de trabajo
- Primero inspeccionar el proyecto.
- Antes de editar, presentar un diagnóstico y un plan de implementación.
- Esperar aprobación del usuario antes de modificar archivos.
- Trabajar por etapas pequeñas.
- Al terminar cada etapa ejecutar:
  npx tsc --noEmit
- Corregir los errores introducidos antes de continuar.
- No generar APK ni ejecutar EAS Build sin autorización explícita.
- Informar qué archivos se modificaron y por qué.

## Prioridad
La fidelidad a la maqueta original y la preservación de la lógica
existente tienen prioridad sobre agregar funcionalidades nuevas.
