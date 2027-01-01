-- =================================================================
-- 39. Completar el NIT de un cliente ya registrado, desde el POS
--
-- Solo un administrador puede modificar clientes (migración 20), pero es el
-- cajero quien recibe el NIT al cobrar. Esta función le permite una única
-- cosa: llenar el NIT de un cliente que no tiene (vacío o CF). No cambia un
-- NIT existente, ni el límite de crédito, ni ningún otro dato.
--
-- Repetirla con el mismo NIT no hace nada (reintentos de la cola offline).
-- No modifica datos al aplicarse ni depende de las migraciones 32-38. Se
-- puede volver a ejecutar.
-- =================================================================

-- "1234567-8", "1234567 8" y "12345678" son el mismo NIT; CF = sin NIT.
-- Igual que normalizarNit() en src/cliente-pos.js.
CREATE OR REPLACE FUNCTION normalizar_nit(p_nit TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(NULLIF(regexp_replace(upper(COALESCE(p_nit, '')), '[^0-9A-Z]', '', 'g'), 'CF'), '');
$$;

CREATE OR REPLACE FUNCTION completar_nit_cliente(p_cliente_id UUID, p_nit TEXT)
RETURNS clientes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_nit TEXT := normalizar_nit(p_nit);
  v_cliente clientes;
  v_otro TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM perfiles WHERE id = auth.uid()) THEN
    RAISE EXCEPTION 'Sesión no válida: inicia sesión para agregar el NIT.';
  END IF;

  IF v_nit !~ '^[0-9]{1,12}[0-9K]$' THEN
    RAISE EXCEPTION 'El NIT solo lleva números y, si acaso, una K al final.';
  END IF;

  -- Dos equipos con el mismo NIT a la vez: el segundo espera y ve al primero.
  PERFORM pg_advisory_xact_lock(hashtextextended('nit|' || v_nit, 0));

  SELECT * INTO v_cliente FROM clientes WHERE id = p_cliente_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El cliente no existe.';
  END IF;

  IF normalizar_nit(v_cliente.nit) = v_nit THEN
    RETURN v_cliente;
  END IF;
  IF normalizar_nit(v_cliente.nit) <> '' THEN
    RAISE EXCEPTION '% ya tiene otro NIT (%). Solo un administrador puede cambiarlo.', v_cliente.nombre, v_cliente.nit;
  END IF;

  SELECT nombre INTO v_otro FROM clientes
  WHERE id <> p_cliente_id AND normalizar_nit(nit) = v_nit LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Ese NIT ya está registrado a nombre de %.', v_otro;
  END IF;

  UPDATE clientes SET nit = regexp_replace(upper(p_nit), '[^0-9K-]', '', 'g')
  WHERE id = p_cliente_id
  RETURNING * INTO v_cliente;
  RETURN v_cliente;
END;
$$;

REVOKE EXECUTE ON FUNCTION completar_nit_cliente(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION completar_nit_cliente(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
