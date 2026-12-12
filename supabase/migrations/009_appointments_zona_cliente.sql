-- 009 — Zona horaria del paciente en cada cita
--
-- Añade appointments.zona_cliente: identificador IANA (p. ej. 'America/Cancun',
-- 'Europe/Madrid') de la zona en la que está el paciente cuando es distinta de
-- la de Mérida. Solo lo rellena el asistente de WhatsApp (API /api/agente/reservar)
-- cuando la persona indicó otra ciudad o país. NULL = la hora de la cita es la
-- hora de Mérida y no hay otra hora que mostrar (todas las citas anteriores y
-- las de /agendar y del alta manual).
--
-- Fecha y hora de la cita (fecha, hora_inicio, hora_fin) siguen siendo SIEMPRE
-- hora de Mérida (America/Merida, UTC-6 todo el año); zona_cliente solo sirve
-- para mostrar al paciente y a la terapeuta la hora local del paciente.
--
-- Compatible hacia atrás: columna opcional sin valor por defecto, el código
-- actual (que no la envía) sigue funcionando. Hay que ejecutarla ANTES de
-- desplegar el código que escribe "zona_cliente".

alter table public.appointments
  add column if not exists zona_cliente text;

comment on column public.appointments.zona_cliente is
  'Zona IANA del paciente cuando difiere de Mérida (solo citas del agente de '
  'WhatsApp). NULL = sin otra zona. fecha/hora_inicio/hora_fin son siempre hora de Mérida.';
