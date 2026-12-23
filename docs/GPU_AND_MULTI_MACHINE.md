# Running on a GPU and on more than one computer

Neither of these was tested while building the project. Try them before you show them.

## CUDA on your own NVIDIA GPU

On Windows install the NVIDIA driver on Windows and use WSL2 Ubuntu. Then:

```bash
sudo apt-get install -y nvidia-cuda-toolkit
nvidia-smi                      # the GPU must be listed
make cuda
./engine/bin/rp_cuda --probe    # {"cuda":true,...}
./engine/bin/cuda_bench 2480 3508 10
```

Restart the app. The CUDA tab in Performance Lab can then run. CUDA is not offered on the Marking page, because most laptops (ours included) have integrated GPUs that cannot run CUDA.

## CUDA on Google Colab (free NVIDIA GPU)

Runtime, Change runtime type, T4 GPU. Upload `redpen-final.zip` in the Files panel, then run these cells:

```
!nvidia-smi
```

```
!unzip -q -o redpen-final.zip
%cd redpen
!apt-get -qq update > /dev/null; apt-get -qq install -y tesseract-ocr libtesseract-dev libleptonica-dev libcurl4-openssl-dev libcjson-dev libjpeg-dev openmpi-bin libopenmpi-dev > /dev/null
!pip -q install -r requirements.txt
!make -s all cuda && ./engine/bin/rp_cuda --probe
```

```
!./engine/bin/cuda_bench 2480 3508 10
```

```
!make -s job
!./engine/bin/rp_sequential --manifest data/cli/job.txt | tail -1
!./engine/bin/rp_cuda --manifest data/cli/job.txt --variant naive | tail -1
!./engine/bin/rp_cuda --manifest data/cli/job.txt --variant tiled | tail -1
```

In the last lines, `pre_ms` is the image cleaning time (the part on the GPU) and `wall_ms` the total.

## Without a GPU

`make emulate` runs the kernel code on the CPU to check that the logic gives correct images. It says nothing about GPU speed, so never show it as a GPU result.

## MPI on several computers

1. Same Linux and Open MPI version on every computer, on the same network.
2. Password free SSH from the first computer to the others.
3. The project, the built binaries and `data/cli` must be at the same path on every computer (copy them or share the folder with NFS).
4. Make a host file:

```
192.168.1.10 slots=2
192.168.1.11 slots=2
```

5. On the first computer:

```bash
make job
mpirun -np 4 --hostfile hosts.txt ./engine/bin/rp_mpi --manifest $PWD/data/cli/job.txt
```

The job file made by `make job` holds full paths, which is why the paths must match. The summary and worker lines show which host each rank ran on. The dashboard starts MPI on one computer only.
