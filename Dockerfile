FROM denoland/deno:2.1.4
WORKDIR /app
COPY . .
EXPOSE 3333
CMD ["deno", "run", "--allow-net", "--allow-read", "proxy.ts"]
