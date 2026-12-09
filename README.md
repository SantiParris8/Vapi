# Vapi

Mini web para gestionar compras, ventas, stock e ingresos mensuales en pesos uruguayos.

## Usar la web publicada

1. Abrí [Vapi](https://santiparris8.github.io/Vapi/).
2. Tocá **🔑 Desbloquear** e ingresá tu llave para consultar, comprar y vender en el inventario compartido.
3. Para cerrar el acceso, tocá **🔑 Desbloqueado** y luego **Bloquear**.

**Modo local** guarda sus propios registros en ese navegador. Para trabajar con los datos compartidos, conectá GitHub antes de cargar registros.

Las unidades de una compra que queden sin asignar se guardan como **Sin sabor**. La web sugiere marcas, sabores de la marca elegida, proveedores, clientes, vendedores, métodos de pago y conceptos de costos a partir del historial.

En **Compras** y **Ventas** podés editar o eliminar cada registro. Eliminar una venta devuelve sus unidades al stock. Si modificar o eliminar una compra deja unidades vendidas sin respaldo, Vapi rechaza el cambio.

En **Stock → Sugerencias** podés ocultar o volver a mostrar opciones del autocompletado. Los sabores se administran por marca. Este ajuste conserva los registros y las unidades en stock.

Al cargar una compra, Vapi reparte el envío y los otros costos entre sus unidades. **Ingresos** muestra las ventas, el costo de las unidades vendidas y la ganancia bruta para el mes elegido, los últimos tres meses (incluido el actual) o un año. Para calcular el costo de cada venta, Vapi consume primero las unidades de la compra más antigua registrada de esa marca y sabor.

## Publicar otra instancia

- Publicá `docs/` desde la rama `main` en **Settings → Pages → Deploy from a branch**.
- Subí este proyecto también a un repositorio de datos **privado**, con **Actions** habilitado y `save.yml` en su rama predeterminada. Si lo llamás igual que el repositorio de Pages más el sufijo `-datos`, Vapi sugerirá su nombre automáticamente.
- La web sirve archivos estáticos. El agente **Guardar en Vapi** valida las operaciones y guarda `data/ledger.json` en GitHub. El historial de Git conserva los cambios. Los datos del repositorio privado quedan fuera de los archivos publicados por Pages.
- La instancia publicada usa `relay/worker.mjs` para mantener la credencial del servicio fuera de GitHub Pages. Alojá el Worker con `VAPI_KEY` y `VAPI_GITHUB_TOKEN` como secretos. El token fine-grained usa **Actions · Read and write** y **Contents · Read** solo en el repositorio privado de datos.

Para servir la web en local, ejecutá `python -m http.server 8000 --directory docs` y abrí `http://localhost:8000`.
