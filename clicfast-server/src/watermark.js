import sharp from 'sharp';

/**
 * Gera SVG de marca d'água diagonal ("Fotoclic Preview") proporcional à resolução da foto,
 * replicando fielmente o padrão visual do upload web (utils/imageProcessing.ts).
 */
function buildWatermarkSvg(width, height, text = 'Fotoclic Preview') {
    const fontSize = Math.max(22, Math.round(width / 22));
    const strokeWidth = Math.max(1.5, Math.round(fontSize / 16));
    const stepX = Math.round(fontSize * text.length * 0.62 * 1.45);
    const stepY = Math.round(fontSize * 3.5);

    const texts = [];
    let row = 0;
    for (let y = -Math.round(height * 0.6); y < Math.round(height * 1.6); y += stepY) {
        const xOffset = row % 2 === 1 ? Math.round(stepX / 2) : 0;
        for (let x = -Math.round(width * 0.6); x < Math.round(width * 1.6); x += stepX) {
            const px = x + xOffset;
            texts.push(
                `<text x="${px}" y="${y}" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="700" text-anchor="middle" dominant-baseline="middle" fill="rgba(255,255,255,0.55)" stroke="rgba(0,0,0,0.50)" stroke-width="${strokeWidth}" paint-order="stroke">${text}</text>`
            );
        }
        row++;
    }

    return Buffer.from(`
        <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
            <g transform="rotate(-30 ${Math.round(width / 2)} ${Math.round(height / 2)})">
                ${texts.join('')}
            </g>
        </svg>
    `);
}

/**
 * Processa foto recebida da câmera via FTP:
 * 1) Corrige orientação EXIF automaticamente (.rotate()) — fotos verticais nunca ficam deitadas!
 * 2) Gera Original limpo pronto para venda em 4K/full-res
 * 3) Gera Preview 2K WebP com marca d'água oficial FotoClic
 * 4) Gera Thumb 500px WebP para carregamento ultra-rápido na galeria
 * 5) Gera buffer JPEG otimizado (< 4MB) para AWS Rekognition
 */
export async function processCameraImage(inputPath) {
    // Pipeline base com auto-rotação EXIF respeitando fotos verticais de Canon/Sony/Nikon
    const basePipeline = sharp(inputPath, { failOn: 'none' }).rotate();
    const meta = await basePipeline.metadata();

    // Aplica auto-rotação no original em JPEG de altíssima qualidade (ou preserva buffer se orientação normal)
    let originalBuffer;
    let width = meta.width || 0;
    let height = meta.height || 0;

    if (meta.orientation && meta.orientation !== 1) {
        const rotated = await sharp(inputPath, { failOn: 'none' })
            .rotate()
            .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
            .toBuffer({ resolveWithObject: true });
        originalBuffer = rotated.data;
        width = rotated.info.width;
        height = rotated.info.height;
    } else {
        const { readFile } = await import('fs/promises');
        originalBuffer = await readFile(inputPath);
    }

    // 1. Thumb 500px WebP (sem marca d'água para miniatura rápida)
    const thumbBuffer = await sharp(originalBuffer)
        .resize({ width: 500, height: 500, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();

    // 2. Preview 2K (2048px) WebP + Marca d'água diagonal
    const previewResized = await sharp(originalBuffer)
        .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
        .toBuffer({ resolveWithObject: true });

    const watermarkSvg = buildWatermarkSvg(previewResized.info.width, previewResized.info.height);
    const previewBuffer = await sharp(previewResized.data)
        .composite([{ input: watermarkSvg, top: 0, left: 0 }])
        .webp({ quality: 85 })
        .toBuffer();

    // 3. Buffer JPEG leve (< 4MB) para AWS Rekognition (mesmo para câmeras de 50MP+)
    const rekognitionBuffer = await sharp(originalBuffer)
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 84 })
        .toBuffer();

    return {
        originalBuffer,
        previewBuffer,
        thumbBuffer,
        rekognitionBuffer,
        width,
        height,
        originalSizeBytes: originalBuffer.length,
    };
}
