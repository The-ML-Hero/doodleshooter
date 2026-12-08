# Kingdom of Dawn: the game is a static site, served here by nginx.
# (LAN play needs serve.py's WebSocket relay, which this image does not include; see README.)
FROM nginx:1.27-alpine

# the site files (.dockerignore keeps the raw source asset packs and tooling out)
COPY . /usr/share/nginx/html

# caching: vendor/ holds fixed library builds and assets/ the converted textures, meshes and the foot
# soldier's model, so both are cached for long; the game's own code is revalidated on each load.
# The .fbx animations are binary but compress well, hence octet-stream in gzip_types.
RUN printf 'server {\n\
    listen 80;\n\
    server_name _;\n\
    root /usr/share/nginx/html;\n\
    index index.html;\n\
    gzip on;\n\
    gzip_types text/plain text/css application/javascript application/json image/svg+xml application/octet-stream;\n\
    location /vendor/ {\n\
        expires 30d;\n\
        add_header Cache-Control "public, immutable";\n\
    }\n\
    location /assets/ {\n\
        expires 7d;\n\
        add_header Cache-Control "public";\n\
    }\n\
    location / {\n\
        add_header Cache-Control "no-cache";\n\
        try_files $uri $uri/ /index.html;\n\
    }\n\
}\n' > /etc/nginx/conf.d/default.conf

EXPOSE 80
