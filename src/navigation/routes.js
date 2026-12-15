import { gymConfig } from '../config/gymConfig.js'

export const primaryNavItems = [
  { id: 'home', path: '/', label: 'Inicio', title: gymConfig.identity.name, eyebrow: gymConfig.identity.tagline ?? gymConfig.identity.slogan, icon: 'home' },
  { id: 'reservations', path: '/reservas', label: 'Reservas', title: 'Reservas', eyebrow: 'Calendario, horarios y tus clases', icon: 'calendar', feature: 'reservations' },
  { id: 'wod', path: '/wod', label: 'Entrenamiento', title: 'Entrenamiento', eyebrow: 'Hoy, historial y progreso', icon: 'wod', feature: 'wod' },
  { id: 'community', path: '/comunidad', label: 'Comunidad', title: 'Comunidad', eyebrow: 'Actividad, ranking y noticias', icon: 'community', feature: 'community' },
  { id: 'profile', path: '/perfil', label: 'Perfil', title: 'Perfil', eyebrow: 'Plan, datos y configuración', icon: 'profile' },
]

export const secondaryRoutes = [
  { id: 'plans', path: '/planes', label: 'Planes', title: 'Planes', eyebrow: 'Entrena a tu ritmo', parentId: 'profile', hidden: true },
  { id: 'trial', path: '/prueba', label: 'Primera clase', title: 'Primera clase', eyebrow: `Conoce ${gymConfig.identity.name}`, parentId: 'home', hidden: true },
  { id: 'prs', path: '/mis-pr', label: 'Mis PR', title: 'Mis PR', eyebrow: 'Marcas que se celebran', parentId: 'wod', hidden: true },
  { id: 'lifts', path: '/mis-levantamientos', label: 'Mis levantamientos', title: 'Mis levantamientos', eyebrow: 'Análisis de técnica', parentId: 'wod', hidden: true, feature: 'liftAnalysis', roles: ['student', 'coach', 'admin'] },
  { id: 'wod-prs', path: '/wod/pr', label: 'PR', title: 'Mis PR', eyebrow: 'Marcas que se celebran', parentId: 'wod', hidden: true, aliasOf: 'prs' },
  { id: 'ranking', path: '/ranking', label: 'Ranking', title: `Ranking ${gymConfig.identity.name}`, eyebrow: 'Mejores marcas del box', parentId: 'community', hidden: true, feature: 'wod' },
  { id: 'community-ranking', path: '/comunidad/ranking', label: 'Ranking', title: `Ranking ${gymConfig.identity.name}`, eyebrow: 'Mejores marcas del box', parentId: 'community', hidden: true, aliasOf: 'ranking', feature: 'wod' },
  { id: 'login', path: '/login', label: 'Login', title: `Acceso ${gymConfig.identity.name}`, eyebrow: 'Entrena acompañado', parentId: 'profile', hidden: true },
  { id: 'password-update', path: '/actualizar-password', label: 'Actualizar contraseña', title: 'Actualizar contraseña', eyebrow: 'Acceso seguro', parentId: 'profile', hidden: true },
  { id: 'force-password-change', path: '/cambio-password-obligatorio', label: 'Cambio de contraseña', title: 'Cambio de contraseña', eyebrow: 'Acceso seguro', parentId: 'profile', hidden: true },
  { id: 'admin', path: '/admin', label: 'Admin', title: `Admin ${gymConfig.identity.name}`, eyebrow: 'Gestión segura del box', parentId: 'profile', hidden: true, roles: ['admin'] },
  { id: 'coach', path: '/coach', label: 'Coach', title: 'Modo Coach', eyebrow: 'Asistencia del día', parentId: 'profile', hidden: true, roles: ['admin', 'coach'], feature: 'coachManagement' },
]

export const routeAliases = [
  { from: '/horarios', to: '/reservas' },
  { from: '/calendario', to: '/reservas' },
  { from: '/mis-reservas', to: '/reservas' },
  { from: '/historial-reservas', to: '/reservas' },
  { from: '/wod-hoy', to: '/wod' },
  { from: '/resultados', to: '/wod' },
  { from: '/actividad', to: '/comunidad' },
  { from: '/eventos', to: '/comunidad' },
  { from: '/noticias', to: '/comunidad' },
  { from: '/cumpleanos', to: '/comunidad' },
  { from: '/configuracion', to: '/perfil' },
  { from: '/ayuda', to: '/perfil' },
]

export const pages = [...primaryNavItems, ...secondaryRoutes]

export function getRouteMeta(pathname) {
  const direct = pages.find((item) => item.path === pathname)
  if (direct) return direct

  const alias = routeAliases.find((item) => item.from === pathname)
  if (alias) return pages.find((item) => item.path === alias.to) ?? primaryNavItems[0]

  return primaryNavItems[0]
}

export function getPrimaryNavItemsForUser() {
  return primaryNavItems.filter((item) => !item.feature || gymConfig.features[item.feature])
}

export function getActiveNavId(pathname) {
  const route = getRouteMeta(pathname)
  return route.parentId ?? route.id
}

export function getPathForPageId(pageId) {
  const route = pages.find((item) => item.id === pageId || item.aliasOf === pageId)
  return route?.path ?? '/'
}

export function userCanAccessRoute(route, currentUser) {
  if (route?.feature && !gymConfig.features[route.feature]) return false
  if (!route?.roles?.length) return true
  const hasAllowedRole = route.roles.includes(currentUser?.role)
  const isActiveProfile = currentUser?.status === 'active'
  return hasAllowedRole && isActiveProfile
}
