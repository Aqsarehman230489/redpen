/* hybrid: mpi hands batches to ranks, each rank splits its batch with openmp
   mpirun -np 3 --bind-to none rp_hybrid --manifest job.txt --threads 2 */
#include "../mpi/farm.h"

int main(int argc, char **argv) {
    return rp_farm_main(argc, argv, 1);
}
