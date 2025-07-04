import express from 'express';
import fetch from 'node-fetch';
import FormData from 'form-data';

const app = express();
const PORT = process.env.PORT || 3001;

app.get('/scrape', async (req, res) => {
  const rutdv = req.query.rutdv;

  if (!rutdv) {
    return res.status(400).json({ error: 'Falta parámetro rutdv' });
  }

  let formdata = new FormData();
  formdata.append("rutdv", rutdv);
  formdata.append("search", "Buscar");

  try {
    const response = await fetch("https://cosecha.frutoslaaguada.cl/index.php", {
      method: 'POST',
      body: formdata
    });

    const html = await response.text();
    res.send(html);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error al obtener datos' });
  }
});

app.get('/', (req, res) => {
  res.send('✅ Proxy funcionando. Usa /scrape?rutdv=...');
});

app.listen(PORT, () => {
  console.log(`Servidor proxy escuchando en puerto ${PORT}`);
});
