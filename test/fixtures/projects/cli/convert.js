const Ffmpeg = require('fluent-ffmpeg');

// node convert.js <input> <output>
const [input, output] = process.argv.slice(2);
const command = new Ffmpeg({ source: input, timeout: 30 })
  .withVideoCodec('mpeg4')
  .withSize('32x?')
  .withFps(5)
  .addOption('-threads', '1')
  .on('start', (line) => console.log('start', line.split(' ')[0]))
  .on('progress', (p) => console.log('progress', Math.round(p.percent)))
  .on('end', () => console.log('done'))
  .on('error', (err) => {
    console.error(err.message);
    process.exitCode = 1;
  });

command.saveToFile(output);
