FROM node:20-slim

# Fontes padrão para renderização nítida da marca d'água SVG via Sharp/librsvg
RUN apt-get update && apt-get install -y --no-install-recommends \
    fontconfig \
    fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

EXPOSE 21 8080 50000-50100

CMD ["node", "src/index.js"]
