# Running on a GPU and on more than one computer

CUDA was run on Google Colab (Tesla T4) on 23 December 2026. MPI on several computers was not tested; try it before you show it.

## CUDA on your own NVIDIA GPU

On Windows install the NVIDIA driver on Windows and use WSL2 Ubuntu. Then:

```bash
sudo apt-get install -y nvidia-cuda-toolkit
nvidia-smi                      # the GPU must be listed
make cuda
./engine/bin/rp_cuda --probe    # {"cuda":true,...}
./engine/bin/cuda_bench 2480 3508 10
```

Restart the app. The CUDA tab in Performance Lab can then run, and the CUDA card on the Marking page unlocks for answer sheet quizzes. On a laptop with only an integrated GPU (ours), the card stays locked and Performance Lab shows the Colab results instead.

## CUDA on Google Colab (free NVIDIA GPU)

Easiest: open `docs/RedPen_CUDA_on_Colab.ipynb` in Colab (File, Upload notebook) and run its cells. It checks the GPU, asks for `redpen-final.zip`, builds, and prints the results tables. Step 5 starts the whole RedPen app on the Colab GPU and gives a link, so CUDA can be picked on the Marking page like any other engine (Sample quiz, 12 sample sheets, Marking, CUDA GPU, Mark). The copy in `docs` keeps the output of our run on 23 December 2026.

Results of that run (Tesla T4, compute 7.5):

| 3x3 blur, one A4 page | best block | kernel | copy to GPU | copy back |
|---|---|---|---|---|
| naive | 128 | 0.333 ms | 1.85 ms | 2.08 ms |
| tiled, shared memory | 128 | 0.528 ms | 2.33 ms | 2.08 ms |

| 12 sample sheets | image cleaning | total |
|---|---|---|
| Sequential (CPU) | 1508.3 ms | 4143.2 ms |
| CUDA naive | 1464.4 ms | 5237.3 ms |
| CUDA tiled | 1168.6 ms | 3772.7 ms |

One run each. Image cleaning also includes loading each page and finding its corner marks on the CPU, and OCR runs on Colab's shared CPU, so the totals move from run to run.

By hand: Runtime, Change runtime type, T4 GPU. Upload `redpen-final.zip` in the Files panel, then run these cells:

```
!nvidia-smi
```

```
!unzip -q -o redpen-final.zip
%cd redpen
import os; os.environ["PATH"] = "/usr/local/cuda/bin:" + os.environ["PATH"]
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
