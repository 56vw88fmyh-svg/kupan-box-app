# Reservas y avisos de vencimiento

Las reservas de alumno y las reservas manuales de coach/admin usan una función interna compartida. Exige perfil activo, plan activo y pagado, vigencia actual y para la fecha de la clase, y tokens disponibles. Full conserva su límite diario y no consume tokens. El balance se bloquea antes de comprobarlo y consumirlo para serializar solicitudes simultáneas. La opción histórica de reservar sin membresía devuelve error incluso para administradores. Los clientes no tienen permiso INSERT sobre reservas y la función interna no está expuesta a los roles de API.

El alumno mantiene el cierre previo a la clase. El coach puede seguir agregando asistentes a una clase en curso, sujeto a las mismas restricciones de plan y tokens. La consulta de plan activo usa el calendario de America/Santiago.

Las notificaciones llegan a la campana de cada administrador activo; no envían correo ni WhatsApp. El trabajo `kupan-admin-membership-expirations` se ejecuta cada hora al minuto 5 mediante pg_cron, sin depender de iniciar sesión. Genera avisos a 7, 3 y 1 día de la fecha final inclusiva del plan. Al comenzar el día siguiente en Chile genera el aviso de plan vencido. Recupera avisos de vencimiento pendientes tras una interrupción; las claves por administrador, membresía, fecha y hito evitan duplicados. Una renovación vigente suprime avisos obsoletos de planes anteriores. Los planes pausados, cancelados o impagos no generan estos avisos.

Migraciones: `20261125120000_reservation_membership_guards.sql` y `20261125121000_admin_membership_notifications.sql`. Aplicar ambas en ese orden con una conexión de administración y registrar las versiones en el historial de migraciones de Supabase. La segunda requiere pg_cron.

Validación local: `npm run check`, `npm test` (incluye PostgreSQL embebido con PGlite), y las pruebas E2E públicas y de accesibilidad. PGlite ejecuta las funciones reales; solo sustituye la infraestructura de cron por una tabla de prueba. No acredita por sí solo concurrencia de conexiones ni el reloj real de producción.

Verificar en Supabase los privilegios de INSERT/EXECUTE, `cron.job`, `cron.job_run_details` y la función de avisos. Las pruebas remotas transaccionales deben terminar con ROLLBACK y no conservar cambios de membresías ni reservas.

La interfaz 2.2.5 conserva la base de producción 2.2.4 (`fbb4c36`, documentación de release `5476df4`) y actualiza el worker a `v20261125-membership-guards` para ofrecer la actualización a instalaciones existentes. Main incorpora esa release para que los despliegues automáticos mantengan sus funciones.

Verificación en Supabase: 14 escenarios aprobados dentro de BEGIN/ROLLBACK (alumno/coach: vencido, sin tokens, impago, fecha posterior a la vigencia y reserva válida; avisos de 7/3/1 días y vencimiento con deduplicación). Al no existir cuentas coach activas, se simuló ese rol con una modificación no confirmada que también se revirtió. Se comprobaron los privilegios de API, el cron activo y se registraron ambas versiones de migración. Una primera ejecución real generó los avisos pendientes.
