// Cliente de la venta: NIT y nombre abiertos, compartido por los dos POS.
// En cualquiera de los dos campos se puede buscar un cliente registrado
// (por NIT o nombre) o escribir uno nuevo, que se registra al cobrar. Si el
// cliente ya existe pero sin NIT, el NIT escrito se le agrega a él.
// Vacío = Consumidor Final (CF).
const MAX_SUGERENCIAS = 50;
const FORMATO_NIT = /^\d{1,12}[\dK]$/; // ya normalizado

// "1234567-8", "1234567 8" y "12345678" son el mismo NIT. CF = sin NIT.
function normalizarNit(texto) {
  const nit = String(texto || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return nit === 'CF' ? '' : nit;
}

function claveNombre(texto) {
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

// alCambiar(cliente | null) se llama solo cuando cambia el cliente elegido.
function crearSelectorCliente({ inputNit, inputNombre, estadoEl, supabase, alCambiar }) {
  let clientes = [];
  let elegido = null;
  let activa = -1;

  const contenedor = inputNit.closest('.relative');
  const lista = document.createElement('div');
  lista.id = 'cliente-sugerencias';
  lista.setAttribute('role', 'listbox');
  lista.className = 'hidden absolute left-0 right-0 top-full mt-1 z-30 max-h-52 overflow-y-auto rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-2xl p-1 text-xs';
  contenedor.appendChild(lista);

  const campos = [inputNit, inputNombre];
  campos.forEach((c) => {
    c.setAttribute('role', 'combobox');
    c.setAttribute('aria-controls', lista.id);
    c.setAttribute('aria-expanded', 'false');
  });

  const abierta = () => !lista.classList.contains('hidden');

  // Qué representa lo escrito:
  // { cliente } | { completar, nit } | { nuevo } | { error } | {} (CF)
  function interpretar() {
    const nit = normalizarNit(inputNit.value);
    if (elegido && (!nit || normalizarNit(elegido.nit))) return { cliente: elegido };
    const nombre = inputNombre.value.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
    const clave = claveNombre(nombre);
    const mismoNombre = clave ? clientes.filter((c) => claveNombre(c.nombre) === clave) : [];

    if (nit) {
      const mismoNit = clientes.filter((c) => normalizarNit(c.nit) === nit);
      if (mismoNit.length === 1) return { cliente: mismoNit[0] };
      if (mismoNit.length > 1) {
        const exacto = mismoNit.filter((c) => mismoNombre.includes(c));
        return exacto.length === 1 ? { cliente: exacto[0] }
          : { error: 'Hay varios clientes con ese NIT: elige uno de la lista.' };
      }
      if (!FORMATO_NIT.test(nit)) return { error: 'El NIT solo lleva números y, si acaso, una K al final.' };
      if (!nombre) return { error: 'NIT nuevo: escribe también el nombre para registrarlo.' };
      const nitEscrito = inputNit.value.trim().toUpperCase();
      const sinNit = elegido ? [elegido] : mismoNombre.filter((c) => !normalizarNit(c.nit));
      if (sinNit.length === 1) return { completar: sinNit[0], nit: nitEscrito };
      if (sinNit.length > 1) return { error: 'Hay varios clientes con ese nombre sin NIT: elige uno de la lista.' };
      return { nuevo: { nombre, nit: nitEscrito }, repetido: mismoNombre.length > 0 };
    }

    if (!clave || /^(cf|consumidor final( \(cf\))?)$/.test(clave)) return {};
    if (mismoNombre.length === 1) return { cliente: mismoNombre[0] };
    if (mismoNombre.length > 1) return { error: 'Hay varios clientes con ese nombre: elige uno de la lista.' };
    return { nuevo: { nombre, nit: 'CF' } };
  }

  function pintarEstado() {
    const r = interpretar();
    let texto = 'Vacío = Consumidor Final (CF)';
    let color = 'text-slate-500 dark:text-slate-400';
    if (r.cliente) {
      texto = '✓ Cliente registrado';
      color = 'text-emerald-700 dark:text-emerald-400';
    } else if (r.completar) {
      texto = `✓ Cliente registrado sin NIT: se le agregará ${r.nit} al cobrar.`;
      color = 'text-emerald-700 dark:text-emerald-400';
    } else if (r.error || r.nuevo) {
      color = 'text-amber-700 dark:text-amber-300';
      texto = r.error || (r.repetido
        ? 'Ya hay un cliente con ese nombre y otro NIT: se registrará otro al cobrar.'
        : `Cliente nuevo${r.nuevo.nit === 'CF' ? ' sin NIT' : ''}: se registrará al cobrar.`);
    }
    estadoEl.textContent = texto;
    estadoEl.className = `mt-1 text-[11px] font-semibold ${color}`;
  }

  function cerrar() {
    lista.classList.add('hidden');
    activa = -1;
    campos.forEach((c) => {
      c.setAttribute('aria-expanded', 'false');
      c.removeAttribute('aria-activedescendant');
    });
  }

  // nitPorAgregar: NIT escrito que aún no tiene el cliente (se conserva a la vista).
  function elegir(cliente, nitPorAgregar) {
    const cambio = (elegido?.id || null) !== (cliente?.id || null);
    elegido = cliente;
    if (cliente) {
      inputNit.value = nitPorAgregar || cliente.nit || 'CF';
      inputNombre.value = cliente.nombre || '';
    }
    pintarEstado();
    if (cambio) alCambiar(cliente);
  }

  function abrir(campo, filtrar) {
    const esNit = campo === inputNit;
    const q = filtrar ? (esNit ? normalizarNit(campo.value) : claveNombre(campo.value)) : '';
    const nitBuscado = normalizarNit(q);
    const halladas = clientes.filter((c) => !q
      || claveNombre(c.nombre).includes(q.toLowerCase())
      || (nitBuscado && normalizarNit(c.nit).includes(nitBuscado))).slice(0, MAX_SUGERENCIAS);

    activa = -1;
    lista.replaceChildren(...halladas.map((c, i) => {
      const opcion = document.createElement('div');
      opcion.id = `cliente-sugerencia-${i}`;
      opcion.setAttribute('role', 'option');
      opcion.setAttribute('aria-selected', 'false');
      opcion.className = 'flex justify-between gap-3 px-3 py-2 rounded-lg cursor-pointer hover:bg-emerald-500/20';
      const nombre = document.createElement('span');
      nombre.className = 'font-bold truncate';
      nombre.textContent = c.nombre;
      const nit = document.createElement('span');
      nit.className = 'font-mono shrink-0';
      nit.textContent = c.nit || 'CF';
      opcion.append(nombre, nit);
      opcion.addEventListener('click', () => {
        // Escribió un NIT que nadie tiene y eligió a un cliente sin NIT: es para él.
        const escrito = normalizarNit(inputNit.value);
        const esSuyo = FORMATO_NIT.test(escrito) && !normalizarNit(c.nit)
          && !clientes.some((x) => normalizarNit(x.nit) === escrito);
        elegir(c, esSuyo ? inputNit.value : null);
        cerrar();
      });
      return opcion;
    }));
    lista.classList.toggle('hidden', halladas.length === 0);
    campo.setAttribute('aria-expanded', String(halladas.length > 0));
  }

  function marcar(campo, indice) {
    const opciones = [...lista.children];
    if (opciones.length === 0) return;
    activa = (indice + opciones.length) % opciones.length;
    opciones.forEach((o, i) => {
      o.setAttribute('aria-selected', String(i === activa));
      o.classList.toggle('bg-emerald-500/20', i === activa);
    });
    campo.setAttribute('aria-activedescendant', opciones[activa].id);
    opciones[activa].scrollIntoView({ block: 'nearest' });
  }

  // Si lo escrito ya corresponde a un cliente registrado, completarlo.
  function reconocer() {
    const { cliente, completar, nit } = interpretar();
    if (cliente || completar) elegir(cliente || completar, nit);
    else pintarEstado();
  }

  lista.addEventListener('mousedown', (e) => e.preventDefault()); // conserva el foco
  campos.forEach((campo) => {
    const otro = campo === inputNit ? inputNombre : inputNit;
    campo.addEventListener('focus', () => { campo.select(); abrir(campo, false); });
    campo.addEventListener('input', () => {
      // A un cliente sin NIT se le puede escribir el suyo: sigue elegido (si se
      // deseleccionara, la página quitaría el pago a crédito y la finca).
      const sinNit = elegido && !normalizarNit(elegido.nit);
      if (elegido && !(sinNit && campo === inputNit)) {
        // Empezó a escribir otro cliente: no mezclarlo con los datos del anterior.
        if (!(sinNit && normalizarNit(inputNit.value))) otro.value = '';
        elegir(null);
      }
      pintarEstado();
      abrir(campo, true);
    });
    campo.addEventListener('blur', () => { cerrar(); reconocer(); });
    campo.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!abierta()) abrir(campo, !elegido);
        if (e.key === 'ArrowDown') marcar(campo, activa + 1);
        else marcar(campo, activa < 0 ? -1 : activa - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (abierta() && activa >= 0) lista.children[activa].click();
        else { cerrar(); reconocer(); }
      } else if (e.key === 'Escape' && abierta()) {
        e.stopPropagation();
        cerrar();
      }
    });
  });

  // Recibe la misma lista que usa la página: un cliente nuevo se agrega ahí.
  function ponerClientes(nuevaLista) {
    clientes = nuevaLista;
    if (elegido) elegido = clientes.find((c) => c.id === elegido.id) || elegido;
    else if (!campos.includes(document.activeElement)) reconocer();
  }

  // Clientes con ese NIT en el servidor: pudo registrarlo otro dispositivo
  // después de la última sincronización.
  async function buscarNitEnServidor(escrito) {
    const nit = normalizarNit(escrito);
    const { data, error } = await supabase.from('clientes').select('*')
      .in('nit', [...new Set([escrito, nit, `${nit.slice(0, -1)}-${nit.slice(-1)}`])]);
    if (error) throw new Error('No se pudo buscar el NIT: ' + (error.message || error));
    const hallados = data || [];
    clientes.push(...hallados.filter((d) => !clientes.some((c) => c.id === d.id)));
    if (hallados.length > 1) throw new Error('Hay varios clientes con ese NIT: elige uno de la lista.');
    return hallados[0] || null;
  }

  // Agrega el NIT a un cliente registrado que no tenía.
  async function completarNit(cliente, nit) {
    // Un cliente que aún no sube al servidor se completa por la cola, como sin internet.
    const enLinea = navigator.onLine && !cliente.pendiente_sync;
    const duenio = enLinea ? await buscarNitEnServidor(nit) : null;
    if (duenio && duenio.id !== cliente.id) {
      elegir(duenio);
      throw new Error(`Ese NIT ya está registrado a nombre de "${duenio.nombre}". Revisa el cliente y vuelve a cobrar.`);
    }

    let cambios = duenio;
    if (!cambios) {
      if (!confirm(`¿Agregar el NIT ${nit} al cliente "${cliente.nombre}"?\n\nQuedará guardado para sus próximas compras.`)) {
        throw new Error('No se agregó el NIT. Para cobrarle sin NIT, deja ese cuadro vacío; si es otra persona, escribe su nombre completo.');
      }
      if (enLinea) {
        const { data, error } = await supabase.rpc('completar_nit_cliente', { p_cliente_id: cliente.id, p_nit: nit });
        if (error) {
          throw new Error(error.code === 'PGRST202'
            ? 'Todavía no se puede agregar el NIT: falta aplicar la migración 39 en Supabase. Deja el NIT vacío para cobrar.'
            : 'No se pudo agregar el NIT: ' + (error.message || error));
        }
        cambios = data;
      } else {
        cambios = { nit, nit_pendiente: true }; // sync-queue.js lo sube antes que la venta
      }
    }
    // La lista pudo recargarse mientras tanto: actualizar el objeto vigente.
    const vigente = clientes.find((c) => c.id === cliente.id) || cliente;
    Object.assign(vigente, cambios);
    await window.CampoAltoDB.clientes.put(vigente);
    elegir(vigente);
    return vigente;
  }

  // Al cobrar: cliente de la venta (null = CF), registrándolo si es nuevo.
  // Lanza un Error con un mensaje para el cajero si falta o sobra algo.
  async function resolver({ credito = false } = {}) {
    const r = interpretar();
    if (r.error) throw new Error(r.error);
    if (r.cliente) {
      elegir(r.cliente);
      return r.cliente;
    }
    if (r.completar) return completarNit(r.completar, r.nit);
    if (!r.nuevo) return null;
    if (credito) throw new Error('Un cliente nuevo todavía no tiene límite de crédito. Regístralo en Clientes con su límite, o cobra de otra forma.');

    // El id nace aquí: sin internet la venta ya puede referirse a él y
    // sync-queue.js registra al cliente antes que la venta.
    let cliente = { id: crypto.randomUUID(), ...r.nuevo, limite_credito: 0, saldo_actual: 0 };
    if (navigator.onLine) {
      const existente = normalizarNit(cliente.nit) && await buscarNitEnServidor(cliente.nit);
      if (existente) {
        elegir(existente);
        return existente;
      }
      const { data, error } = await supabase.from('clientes').insert([cliente]).select().single();
      if (error) throw new Error('No se pudo registrar el cliente: ' + (error.message || error));
      cliente = data || cliente;
    } else {
      cliente.pendiente_sync = true;
    }
    clientes.push(cliente);
    await window.CampoAltoDB.clientes.put(cliente);
    elegir(cliente);
    return cliente;
  }

  function limpiar() {
    inputNit.value = '';
    inputNombre.value = '';
    elegir(null);
  }

  pintarEstado();
  return { ponerClientes, resolver, limpiar };
}

window.ClientePOS = { crearSelectorCliente, normalizarNit };
