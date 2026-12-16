import net from 'net';
import { TcpChat } from './tcp-chat.js';

export function startTcpServer ({ port }) {
  const chat = new TcpChat();

  net.createServer((socket) => {
    const client = {
      write: (text) => socket.write(text),
      buffer: '',
    };

    chat.addClient(client);

    socket.on('data', (textBuffer) => {
      const chunk = textBuffer.toString();
      
      for (let char of chunk) {
        if (char === '\r' || char === '\n') {
          if (client.buffer.trim().length > 0) {
            const messageText = client.buffer;
            client.buffer = ''; // Limpa o buffer imediatamente para evitar duplicação
            chat.processMessage(messageText, client);
          } else {
            socket.write('\r\n> ');
            client.buffer = '';
          }
        } 
        else if (char === '\b' || char === '\u007f' || char === '\x7f') {
          if (client.buffer.length > 0) {
            client.buffer = client.buffer.slice(0, -1);
            socket.write('\b \b');
          }
        } 
        else if (char >= ' ' && char <= '~') {
          client.buffer += char;
          socket.write(char);
        }
      }
    });

    socket.on('error', (error) => console.error(error));
    socket.on('end', () => chat.removeClient(client));

  }).listen(port);

  console.log(`TCP server running at port ${port}`);
}