import http from 'http';
import fs from 'fs';
import path from 'path';

export function startHttpServer ({ port, publicTcpPort }) {
  const FILES_DIR = path.join(process.cwd(), 'files');

  const server = http.createServer((req, res) => {
    const urlParts = req.url.split('/');

    // Se o pedido começar por /files/, serve o ficheiro correspondente
    if (urlParts[1] === 'files' && urlParts[2]) {
      const fileName = decodeURIComponent(urlParts.slice(2).join('/'));
      const filePath = path.join(FILES_DIR, fileName);

      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const fileStream = fs.createReadStream(filePath);
        
        // Define os headers para forçar o download ou visualização correta
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${path.basename(filePath)}"`,
        });

        fileStream.pipe(res);
        return;
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Ficheiro não encontrado.');
        return;
      }
    }

    // Página inicial padrão do servidor HTTP
    const { hostname } = new URL('http://' + (req.headers.host || 'localhost'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`
      <title>TCP Chat & File Server</title>
      <h1>TCP Chat demo & File Server</h1>
      <p>Servidor de chat e partilha de ficheiros ativos.</p>
      <p>Tente ligar via cliente TCP (Netterm, Telnet ou NC):</p>
      <pre>nc ${hostname} ${publicTcpPort}</pre>
    `);
  });

  server.listen(port);

  console.log(`HTTP server running at port ${port}`);
}