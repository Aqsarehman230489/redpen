cc      ?= gcc
mpicc   ?= mpicc
nvcc    ?= nvcc
cflags  := -O3 -std=gnu11 -Wall -Wextra -fopenmp -Iengine/common
libs    := -ltesseract -lcurl -ljpeg -lcjson -lpthread -lm
bin     := engine/bin

core    := engine/common/io.c engine/common/image.c engine/common/align.c \
           engine/common/ocr.c engine/common/eval.c engine/common/sheet.c engine/common/job.c \
           engine/common/ai.c engine/common/photo.c
headers := engine/common/rp.h engine/common/rp_io.h engine/common/ai.h

all: $(bin)/rp_supervisor $(bin)/rp_sequential $(bin)/rp_pthreads $(bin)/rp_openmp $(bin)/rp_mpi $(bin)/rp_hybrid \
     $(bin)/race_demo $(bin)/sched_bench $(bin)/test_core $(bin)/rp_readkey

$(bin):
	mkdir -p $(bin)

$(bin)/rp_supervisor: engine/supervisor/main.c | $(bin)
	$(cc) -O2 -std=gnu11 -Wall -Wextra $< -o $@

$(bin)/rp_readkey: engine/tools/readkey.c $(core) $(headers) | $(bin)
	$(cc) $(cflags) $< $(core) -o $@ $(libs)

$(bin)/rp_sequential: engine/sequential/main.c $(core) $(headers) | $(bin)
	$(cc) $(cflags) $< $(core) -o $@ $(libs)

$(bin)/rp_pthreads: engine/pthreads/main.c $(core) $(headers) | $(bin)
	$(cc) $(cflags) $< $(core) -o $@ $(libs)

$(bin)/rp_openmp: engine/openmp/main.c $(core) $(headers) | $(bin)
	$(cc) $(cflags) $< $(core) -o $@ $(libs)

$(bin)/rp_mpi: engine/mpi/main.c engine/mpi/farm.c engine/mpi/farm.h $(core) $(headers) | $(bin)
	$(mpicc) $(cflags) engine/mpi/main.c engine/mpi/farm.c $(core) -o $@ $(libs)

$(bin)/rp_hybrid: engine/hybrid/main.c engine/mpi/farm.c engine/mpi/farm.h $(core) $(headers) | $(bin)
	$(mpicc) $(cflags) engine/hybrid/main.c engine/mpi/farm.c $(core) -o $@ $(libs)

$(bin)/race_demo: engine/pthreads/race_demo.c | $(bin)
	$(cc) -O0 -std=gnu11 -Wall -pthread $< -o $@

$(bin)/sched_bench: engine/openmp/sched_bench.c engine/common/image.c $(headers) | $(bin)
	$(cc) $(cflags) $< engine/common/image.c -o $@ -lm

$(bin)/test_core: tests/test_core.c $(core) $(headers) | $(bin)
	$(cc) $(cflags) $< $(core) -o $@ $(libs)

# gpu part: only on a machine with the cuda toolkit (nvcc).
# host programs are c, the kernels are cuda c (.cuh, .cu)
cuda: $(bin)/rp_cuda $(bin)/cuda_bench

gpu_c := $(nvcc) -x c -O3 -Iengine/common -Iengine/cuda -Xcompiler -std=gnu11,-fopenmp

$(bin)/obj/launch.o: engine/cuda/launch.cu engine/cuda/kernels.cuh engine/cuda/gpu.h | $(bin)
	mkdir -p $(bin)/obj
	$(nvcc) -O3 -Iengine/cuda -c $< -o $@

$(bin)/rp_cuda: engine/cuda/rp_cuda.c $(bin)/obj/launch.o $(core) $(headers) | $(bin)
	for f in $(core); do $(cc) $(cflags) -c $$f -o $(bin)/obj/$$(basename $$f .c).o || exit 1; done
	$(gpu_c) -c $< -o $(bin)/obj/rp_cuda.o
	$(nvcc) $(bin)/obj/*.o -o $@ $(libs) -lgomp
	rm -f $(bin)/obj/rp_cuda.o

$(bin)/cuda_bench: engine/cuda/cuda_bench.c $(bin)/obj/launch.o | $(bin)
	$(gpu_c) -c $< -o $(bin)/obj/cuda_bench.o
	$(nvcc) $(bin)/obj/cuda_bench.o $(bin)/obj/launch.o -o $@
	rm -f $(bin)/obj/cuda_bench.o

emulate: tests/cuda_emulation.c engine/cuda/kernels.cuh | $(bin)
	$(cc) -O2 -std=gnu11 -Wall -pthread -Iengine/cuda -x c $< -o $(bin)/cuda_emulation && $(bin)/cuda_emulation

test: all emulate
	$(bin)/test_core
	python3 -m pytest -q tests

# job file from the sample sheets, to run any engine by hand
job: all
	python3 scripts/make_job.py

clean:
	rm -rf $(bin)

.PHONY: all cuda emulate test job clean
