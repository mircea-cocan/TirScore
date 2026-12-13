VERSION=v24.18.0
ARCH=arm64
curl -fsSLO "https://nodejs.org/dist/$VERSION/node-$VERSION-linux-$ARCH.tar.xz"
sudo tar -xJf "node-$VERSION-linux-$ARCH.tar.xz" -C /usr/local --strip-components=1
hash -r