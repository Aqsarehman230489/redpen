/* pure mpi: one thread per worker rank
   mpirun -np 3 rp_mpi --manifest job.txt --schedule dynamic --chunk 1 */
#include "farm.h"

int main(int argc, char **argv) {
    return rp_farm_main(argc, argv, 0);
}
