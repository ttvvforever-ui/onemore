# First-party PX4 1.13.3 SITL image for Ubuntu 20.04 hosts, including the
# eventual Orin NX companion computer. The default run scripts can also use
# the public jonasvautherin/px4-gazebo-headless:1.13.3 image.
FROM ubuntu:20.04

ENV DEBIAN_FRONTEND=noninteractive
ENV FIRMWARE_DIR=/root/PX4-Autopilot
ENV HEADLESS=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    cmake \
    git \
    make \
    python3 \
    python3-pip \
    python3-setuptools \
    python3-wheel \
    wget \
    lsb-release \
    gnupg \
    sudo \
    && rm -rf /var/lib/apt/lists/*

RUN git clone --branch v1.13.3 --depth 1 --recursive \
    https://github.com/PX4/PX4-Autopilot.git "$FIRMWARE_DIR"

WORKDIR $FIRMWARE_DIR
RUN bash ./Tools/setup/ubuntu.sh --no-nuttx
RUN DONT_RUN=1 make px4_sitl gazebo

COPY docker/entrypoint.sh /root/entrypoint.sh
RUN chmod +x /root/entrypoint.sh
ENTRYPOINT ["/root/entrypoint.sh"]
