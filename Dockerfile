FROM python:3.11-slim

# Set environment variables
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV DOCKER_CONTAINER=true

# Set working directory
WORKDIR /app

# Install system dependencies (including ffmpeg and curl)
RUN apt-get update && apt-get install -y \
    ffmpeg \
    curl \
    lsof \
    && rm -rf /var/lib/apt/lists/*

# Copy and install python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy the rest of the application
COPY . .

# Expose ports for FastAPI (8000), go2rtc API (1984), and go2rtc WebRTC (8555)
EXPOSE 8000
EXPOSE 1984
EXPOSE 8555

# Run launcher script
CMD ["python", "run.py"]
