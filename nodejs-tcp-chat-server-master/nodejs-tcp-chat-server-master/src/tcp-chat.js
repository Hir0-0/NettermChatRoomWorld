import { Chalk } from 'chalk';
import fs from 'fs';
import path from 'path';
import { getRandomAlias } from './utils.js';

const chalk = new Chalk({ level: 1 });
const VALID_COLORS = ['cyan', 'green', 'yellow', 'magenta', 'blue', 'red', 'white'];
const FILES_DIR = path.join(process.cwd(), 'files');

export class TcpChat {

  #clientList = new Set();

  addClient (client) {
    client.alias = getRandomAlias();
    client.color = chalk.cyan;

    this.#clientList.add(client);

    this._drawWelcome(client);
    this.processMessage(`🟢 O utilizador [${client.alias}] entrou na sala.`, client, { italic: true, system: true });
  }

  _drawWelcome (client) {
    client.write('\x1b[2J\x1b[H');
    client.write(chalk.cyan('===========================================================================\r\n'));
    client.write(chalk.cyan('[+]') + chalk.bgMagenta.bold.white('                  BEM-VINDO AO CHAT DO NETTERM                  ') + chalk.cyan('[+]\r\n'));
    client.write(chalk.cyan('===========================================================================\r\n'));
    client.write(chalk.gray(' Comandos: /ajuda | /users | /files | /download [nome] | /cor [cor]\r\n'));
    client.write(chalk.cyan('---------------------------------------------------------------------------\r\n'));
    client.write('> ');
  }

  processMessage (rawText, client, options = { italic: false, system: false }) {
    const text = rawText.trim();
    if (!text) return;

    // 1. Comando /ajuda
    if (text === '/ajuda' || text === '/help') {
      client.write(chalk.yellow('\r\n--- GUIA E LISTA DE COMANDOS ---\r\n'));
      client.write(chalk.cyan('/alias [Nome]') + chalk.gray('         -> Altera o seu nickname.\r\n'));
      client.write(chalk.cyan('/cor [cor]') + chalk.gray('           -> Altera a cor do nick (cyan, green, yellow, magenta, blue, red, white).\r\n'));
      client.write(chalk.cyan('/users') + chalk.gray('                -> Lista os utilizadores online.\r\n'));
      client.write(chalk.cyan('/clear') + chalk.gray('                -> Limpa o ecrã do chat.\r\n'));
      client.write(chalk.cyan('/files') + chalk.gray('                -> Lista os ficheiros disponíveis.\r\n'));
      client.write(chalk.cyan('/download [nome]') + chalk.gray('      -> Gera o link HTTP direto (Porta 8080).\r\n'));
      client.write(chalk.yellow('----------------------------------------------------\r\n> '));
      return;
    }

    // 2. Comando /users
    if (text === '/users' || text === '/lista') {
      const users = Array.from(this.#clientList).map(c => c.alias.trim()).join(', ');
      client.write(chalk.yellow(`\r\n[Utilizadores Online]: ${users}\r\n> `));
      return;
    }

    // 3. Comando /clear
    if (text === '/clear') {
      this._drawWelcome(client);
      return;
    }

    // 4. Comando /files
    if (text === '/files' || text === '/listar') {
      try {
        if (!fs.existsSync(FILES_DIR)) {
          client.write(chalk.red('\r\n> A pasta "files" não foi encontrada.\r\n> '));
          return;
        }
        const files = fs.readdirSync(FILES_DIR);
        if (files.length === 0) {
          client.write(chalk.yellow('\r\n> A pasta "files" está vazia. Adicione ficheiros lá.\r\n> '));
          return;
        }
        client.write(chalk.yellow('\r\n--- FICHEIROS DISPONÍVEIS NA PASTA "files" ---\r\n'));
        files.forEach(f => {
          const filePath = path.join(FILES_DIR, f);
          const stats = fs.statSync(filePath);
          if (stats.isFile()) {
            const sizeKB = (stats.size / 1024).toFixed(1);
            client.write(chalk.cyan(` • ${f}`) + chalk.gray(` (${sizeKB} KB)\r\n`));
          }
        });
        client.write(chalk.yellow('----------------------------------------------\r\n> '));
      } catch (err) {
        client.write(chalk.red(`\r\n> Erro ao ler a pasta: ${err.message}\r\n> `));
      }
      return;
    }

    // 5. Comando /alias
    if (text.startsWith('/alias ')) {
      const oldAlias = client.alias;
      const newAlias = text.replace(/^\/alias /, '').trim().substring(0, 8);
      client.alias = newAlias;
      return this.processMessage(`[${oldAlias}] mudou o seu nome para [${newAlias}]`, client, { italic: true, system: true });
    }

    // 6. Comando /cor
    if (text.startsWith('/cor ')) {
      const colorName = text.replace(/^\/cor /, '').trim().toLowerCase();
      if (VALID_COLORS.includes(colorName)) {
        client.color = chalk[colorName];
        client.write(chalk.green(`\r\n> Cor alterada para ${colorName} com sucesso!\r\n> `));
      } else {
        client.write(chalk.red(`\r\n> Cor inválida! Opções: ${VALID_COLORS.join(', ')}\r\n> `));
      }
      return;
    }

    // 7. Comando /download
    if (text.startsWith('/download ') || text.startsWith('/baixar ')) {
      const fileName = text.replace(/^\/(download|baixar)\s+/, '').trim().replace(/^["'](.+)["']$/, '$1');

      if (!fileName) {
        client.write(chalk.red('\r\n> Uso correto: /download nome_do_arquivo.ext\r\n> '));
        return;
      }

      const targetPath = path.join(FILES_DIR, fileName);

      if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
        client.write(chalk.red(`\r\n> Erro: Ficheiro "${fileName}" não encontrado na pasta "files". Use /files.\r\n> `));
        return;
      }

      const downloadLink = `http://127.0.0.1:8080/files/${encodeURIComponent(fileName)}`;
      
      client.write(chalk.green('\r\n> [Link de Download Gerado]:\r\n'));
      client.write(chalk.cyan(`> ${downloadLink}\r\n> `));
      return;
    }

    // Mensagem normal
    const styledText = options.italic ? chalk.italic(text) : text;
    const formattedMsg = options.system 
      ? chalk.gray(`[${this._getTimestamp()}] `) + styledText 
      : this._formatMessage({ text: styledText, client });

    console.log(formattedMsg);
    this._broadcast(formattedMsg, client);
  }

  removeClient (client) {
    this.#clientList.delete(client);
    this.processMessage(`🔴 [${client.alias}] abandonou a ligação.`, null, { italic: true, system: true });
  }

  _getTimestamp () {
    const now = new Date();
    return now.toTimeString().split(' ')[0];
  }

  _formatMessage (message) {
    const alias = message.client?.alias ?? '????????';
    const clientColor = message.client?.color || chalk.white;
    const timeStr = this._getTimestamp();
    return chalk.gray(`[${timeStr}] `) + `${clientColor.bold(`[${alias}]`)}> ${message.text}`;
  }

  _broadcast (message, senderClient) {
    for (const [client] of this.#clientList.entries()) {
      // Limpa a linha atual onde o utilizador estava a escrever e imprime a mensagem formatada com novo prompt
      client.write('\r\x1b[K' + message + '\r\n> ');
    }
  }
}